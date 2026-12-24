import fs from 'node:fs';
import makeWASocket, {
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type CacheStore,
  type GroupMetadata,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import type { Boom } from '@hapi/boom';
import type { Db } from '../db/index.js';
import type { Logger } from '../logger.js';
import type { WaConnectionState, WaStatusInfo } from '../types.js';
import type { ActivityStore } from '../features/activity.js';
import { extractText, normalizeJidBase, normalizeJidToPhone } from '../wa/parser.js';

export interface RecentChatMessage {
  messageId: string;
  senderName: string;
  fromMe: boolean;
  text: string;
  createdAtMs: number;
}

export interface ChatSenderInfo {
  jid: string;
  altJid: string | null;
  name: string;
}

interface CachedGroupMeta {
  data: GroupMetadata;
  fetchedAtMs: number;
}

const GROUP_META_TTL_MS = 60_000;
const MAX_STORED_MESSAGES = 5000;

function normalizeJid(jid: string | null | undefined): string | null {
  if (!jid || !jid.includes('@')) return null;
  return normalizeJidBase(jid);
}

export function extractInviteCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Invite link or code is required.');
  const urlMatch = trimmed.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
  const code = (urlMatch ? urlMatch[1] : trimmed).replace(/[^A-Za-z0-9_-]/g, '');
  if (code.length < 10 || code.length > 64) {
    throw new Error('Invalid WhatsApp group invite link or code.');
  }
  return code;
}

function createTtlCache(ttlMs: number = 60 * 60 * 1000, maxSize: number = 2000): CacheStore {
  const store = new Map<string, { value: unknown; expiresAtMs: number }>();
  const prune = () => {
    const now = Date.now();
    for (const [k, entry] of store) {
      if (entry.expiresAtMs <= now) store.delete(k);
    }
    while (store.size > maxSize) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  };

  return {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAtMs <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return entry.value as T;
    },
    set<T>(key: string, value: T): void {
      store.set(key, { value, expiresAtMs: Date.now() + ttlMs });
      if (store.size > maxSize) prune();
    },
    del(key: string): void {
      store.delete(key);
    },
    flushAll(): void {
      store.clear();
    },
  };
}

export function formatBotReply(
  text: string,
  options: { reply_prefix_enabled: boolean; reply_prefix_text: string },
): string {
  if (!options.reply_prefix_enabled) return text;
  const prefix = options.reply_prefix_text.trim();
  if (!prefix) return text;
  if (text.trimStart().toLowerCase().startsWith(prefix.toLowerCase())) {
    return text;
  }
  return `${prefix} ${text}`;
}

export class WaClient {
  private sock: WASocket | null = null;
  private state: WaConnectionState = 'disconnected';
  private latestQr: string | null = null;
  private lastDisconnectReason: string | null = null;
  private updatedAtMs: number = Date.now();
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private pairingRequestedForBoot = false;
  private groupCache = new Map<string, CachedGroupMeta>();
  private messageListeners: Array<(msg: WAMessage) => Promise<void> | void> = [];
  private botSentIds = new Set<string>();
  private msgRetryCounterCache = createTtlCache();
  private outgoingFormatter: ((text: string) => string) | null = null;

  constructor(
    private readonly authDir: string,
    private readonly db: Db,
    private readonly logger: Logger,
    private readonly activity: ActivityStore,
    private readonly options: { initialPairingPhone?: string } = {},
  ) {}

  onMessage(handler: (msg: WAMessage) => Promise<void> | void): void {
    this.messageListeners.push(handler);
  }

  setOutgoingFormatter(formatter: ((text: string) => string) | null): void {
    this.outgoingFormatter = formatter;
  }

  getStatus(): WaStatusInfo {
    const user = this.sock?.user;
    const { jid, lid } = this.getBotIdentities();
    return {
      state: this.state,
      connectedPhone: normalizeJidToPhone(jid),
      connectedName: user?.name ?? null,
      connectedLid: lid,
      lastDisconnectReason: this.lastDisconnectReason,
      hasQr: Boolean(this.latestQr),
      updatedAtMs: this.updatedAtMs,
    };
  }

  getBotIdentities(): { jid: string | null; lid: string | null } {
    const user = this.sock?.user;
    return {
      jid: normalizeJid(user?.id),
      lid: normalizeJid((user as { lid?: string } | undefined)?.lid),
    };
  }

  async getQrDataUrl(): Promise<string | null> {
    if (!this.latestQr) return null;
    try {
      return await QRCode.toDataURL(this.latestQr, { width: 320, margin: 2 });
    } catch {
      return null;
    }
  }

  private setState(state: WaConnectionState, reason?: string | null): void {
    this.state = state;
    this.updatedAtMs = Date.now();
    if (reason !== undefined) {
      this.lastDisconnectReason = reason;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private requireOpenSocket(): WASocket {
    if (!this.sock || this.state !== 'open') {
      throw new Error('WhatsApp is not connected');
    }
    return this.sock;
  }

  async start(): Promise<void> {
    this.stopping = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.clearReconnectTimer();
    const s = this.sock;
    this.sock = null;
    if (s) {
      try {
        s.end(undefined);
      } catch {
        // ignore close errors during shutdown
      }
    }
    this.setState('disconnected', 'Shutdown');
  }

  async logoutAndReset(): Promise<void> {
    this.clearReconnectTimer();
    const current = this.sock;
    this.sock = null;
    if (current) {
      try {
        await current.logout();
      } catch {
        try {
          current.end(undefined);
        } catch {
          // ignore
        }
      }
    }
    this.latestQr = null;
    this.groupCache.clear();
    this.pairingRequestedForBoot = false;
    fs.rmSync(this.authDir, { recursive: true, force: true });
    fs.mkdirSync(this.authDir, { recursive: true });
    this.activity.log({
      level: 'info',
      category: 'whatsapp',
      summary: 'WhatsApp session cleared and reset for re-pairing',
    });
    if (!this.stopping) {
      this.reconnectAttempts = 0;
      await this.connect();
    }
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    const cleaned = phoneNumber.replace(/[^\d]/g, '');
    if (cleaned.length < 7 || cleaned.length > 15) {
      throw new Error('Phone number must contain 7-15 digits in international format (no +).');
    }
    if (!this.sock) {
      throw new Error('WhatsApp socket is not initialized yet.');
    }
    if (this.state === 'open') {
      throw new Error('WhatsApp is already connected.');
    }
    const code = await this.sock.requestPairingCode(cleaned);
    this.activity.log({
      level: 'info',
      category: 'whatsapp',
      summary: `Pairing code requested for ${cleaned.slice(0, 4)}***`,
    });
    return code;
  }

  private async connect(): Promise<void> {
    if (this.stopping) return;
    fs.mkdirSync(this.authDir, { recursive: true });

    this.setState('connecting');
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

    let version: [number, number, number] | undefined;
    try {
      const fetched = await fetchLatestBaileysVersion();
      version = fetched.version;
      this.logger.info({ version, isLatest: fetched.isLatest }, 'Using Baileys WhatsApp Web version');
    } catch (err) {
      this.logger.warn({ err }, 'Could not fetch latest Baileys version; using bundled default');
    }

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, this.logger.child({ module: 'baileys-keys' })),
      },
      logger: this.logger.child({ module: 'baileys' }),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      msgRetryCounterCache: this.msgRetryCounterCache,
      maxMsgRetryCount: 2,
      getMessage: async (key) => {
        if (!key.remoteJid || !key.id) return undefined;
        const msg = this.getCachedMessage(key.remoteJid, key.id);
        return msg?.message ?? undefined;
      },
    });

    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (update) =>
      this.handleConnectionUpdate(sock, state.creds.registered, update),
    );
    sock.ev.on('messages.upsert', (event) => this.handleMessagesUpsert(event));
    sock.ev.on('groups.update', (updates) => {
      for (const u of updates) {
        if (u.id) this.groupCache.delete(u.id);
      }
    });
    sock.ev.on('group-participants.update', (update) => {
      this.groupCache.delete(update.id);
    });
  }

  private async handleConnectionUpdate(
    sock: WASocket,
    isRegistered: boolean | undefined,
    update: { connection?: string; lastDisconnect?: { error?: Error }; qr?: string },
  ): Promise<void> {
    if (this.sock !== sock) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.latestQr = qr;
      this.setState('qr', null);
      this.logger.info('WhatsApp QR updated — scan from Dashboard Overview or terminal below:');
      qrcodeTerminal.generate(qr, { small: true });

      if (
        this.options.initialPairingPhone &&
        !this.pairingRequestedForBoot &&
        !isRegistered
      ) {
        this.pairingRequestedForBoot = true;
        try {
          const code = await sock.requestPairingCode(this.options.initialPairingPhone);
          this.logger.info({ pairingCode: code }, 'WhatsApp 8-digit pairing code generated');
        } catch (err) {
          this.logger.error({ err }, 'Failed to request initial pairing code');
        }
      }
    }

    if (connection === 'open') {
      this.latestQr = null;
      this.reconnectAttempts = 0;
      this.setState('open', null);
      const status = this.getStatus();
      this.logger.info(
        { phone: status.connectedPhone, name: status.connectedName },
        'WhatsApp connection opened',
      );
      this.activity.log({
        level: 'info',
        category: 'whatsapp',
        summary: `Connected as ${status.connectedName ?? status.connectedPhone ?? 'unknown'}`,
      });
    }

    if (connection === 'close') {
      const boom = lastDisconnect?.error as Boom | undefined;
      const statusCode = boom?.output?.statusCode;
      const reasonText =
        statusCode === DisconnectReason.loggedOut
          ? 'Logged out from WhatsApp'
          : boom?.message || `Connection closed (code ${statusCode ?? 'unknown'})`;

      if (statusCode === DisconnectReason.loggedOut) {
        this.latestQr = null;
        this.setState('logged_out', reasonText);
        this.logger.error(
          'WhatsApp logged out. Use Dashboard -> Disconnect/Re-pair or delete /data/auth to link again.',
        );
        this.activity.log({
          level: 'error',
          category: 'whatsapp',
          summary: 'WhatsApp session logged out — re-pairing required',
        });
        return;
      }

      this.setState('disconnected', reasonText);
      if (!this.stopping) {
        this.scheduleReconnect(reasonText);
      }
    }
  }

  private async handleMessagesUpsert(event: {
    type: string;
    messages: WAMessage[];
  }): Promise<void> {
    if (event.type !== 'notify' && event.type !== 'append') return;
    for (const msg of event.messages) {
      if (!msg.key?.remoteJid || !msg.key?.id || !msg.message) continue;
      this.storeMessage(msg);
      if (event.type !== 'notify') continue;
      for (const listener of this.messageListeners) {
        try {
          await listener(msg);
        } catch (err) {
          this.logger.error({ err, chatJid: msg.key.remoteJid }, 'Error in message listener');
        }
      }
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.reconnectTimer || this.stopping) return;
    this.reconnectAttempts += 1;
    const delayMs = Math.min(60_000, Math.round(1000 * Math.pow(2, Math.min(this.reconnectAttempts, 6))));
    this.logger.warn({ attempt: this.reconnectAttempts, delayMs, reason }, 'Scheduling WhatsApp reconnect');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((err) => {
        this.logger.error({ err }, 'WhatsApp reconnect attempt failed');
        this.scheduleReconnect(String(err));
      });
    }, delayMs);
  }

  private storeMessage(msg: WAMessage): void {
    const chatJid = msg.key.remoteJid;
    const messageId = msg.key.id;
    if (!chatJid || !messageId) return;
    try {
      const json = JSON.stringify(msg, BufferJSON.replacer);
      this.db
        .prepare(
          `INSERT INTO wa_messages (chat_jid, message_id, from_me, raw_json, created_at_ms)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(chat_jid, message_id) DO UPDATE SET raw_json = excluded.raw_json`,
        )
        .run(chatJid, messageId, msg.key.fromMe ? 1 : 0, json, Date.now());
    } catch (err) {
      this.logger.debug({ err }, 'Failed to cache WhatsApp message');
    }
  }

  pruneMessageCache(maxRows: number = MAX_STORED_MESSAGES): void {
    this.db
      .prepare(
        `DELETE FROM wa_messages
         WHERE (chat_jid, message_id) NOT IN (
           SELECT chat_jid, message_id FROM wa_messages ORDER BY created_at_ms DESC LIMIT ?
         )`,
      )
      .run(maxRows);
  }

  getCachedMessage(chatJid: string, messageId: string): WAMessage | null {
    const row = this.db
      .prepare('SELECT raw_json FROM wa_messages WHERE chat_jid = ? AND message_id = ?')
      .get(chatJid, messageId) as { raw_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.raw_json, BufferJSON.reviver) as WAMessage;
    } catch {
      return null;
    }
  }

  getRecentMessages(
    chatJid: string,
    sinceMs: number,
    untilMs: number,
    limit: number = 40,
  ): RecentChatMessage[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    // Fetch a bit extra so skipping bot-sent / non-text rows still yields up to `limit` text messages.
    const rows = this.db
      .prepare(
        `SELECT message_id, from_me, raw_json, created_at_ms
         FROM wa_messages
         WHERE chat_jid = ? AND created_at_ms >= ? AND created_at_ms <= ?
         ORDER BY created_at_ms DESC
         LIMIT ?`,
      )
      .all(chatJid, sinceMs, untilMs, safeLimit * 3) as Array<{
      message_id: string;
      from_me: number;
      raw_json: string;
      created_at_ms: number;
    }>;

    const results: RecentChatMessage[] = [];
    for (const row of rows) {
      if (this.wasSentByBot(row.message_id)) continue;
      let msg: WAMessage;
      try {
        msg = JSON.parse(row.raw_json, BufferJSON.reviver) as WAMessage;
      } catch {
        continue;
      }
      const text = extractText(msg.message).trim();
      if (!text) continue;
      const senderName = msg.pushName?.trim() || (row.from_me ? 'Owner' : 'Member');
      results.push({
        messageId: row.message_id,
        senderName,
        fromMe: row.from_me === 1,
        text,
        createdAtMs: row.created_at_ms,
      });
      if (results.length >= safeLimit) break;
    }

    return results.reverse();
  }

  getRecentSenders(chatJid: string, limit: number = 100): ChatSenderInfo[] {
    const safeLimit = Math.max(1, Math.min(300, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT message_id, from_me, raw_json
         FROM wa_messages
         WHERE chat_jid = ?
         ORDER BY created_at_ms DESC
         LIMIT ?`,
      )
      .all(chatJid, safeLimit) as Array<{
      message_id: string;
      from_me: number;
      raw_json: string;
    }>;

    const seen = new Set<string>();
    const results: ChatSenderInfo[] = [];
    for (const row of rows) {
      if (this.wasSentByBot(row.message_id)) continue;
      let msg: WAMessage;
      try {
        msg = JSON.parse(row.raw_json, BufferJSON.reviver) as WAMessage;
      } catch {
        continue;
      }
      const key = msg.key as {
        participant?: string | null;
        participantAlt?: string | null;
        remoteJid?: string | null;
        remoteJidAlt?: string | null;
      };
      const botIds = this.getBotIdentities();
      const jid = row.from_me
        ? botIds.jid || botIds.lid || key.participant || key.remoteJid || ''
        : key.participant || key.remoteJid || '';
      const altJid = key.participantAlt || key.remoteJidAlt || null;
      const name = msg.pushName?.trim() || '';
      if (!jid || !name) continue;
      const dedupeKey = `${normalizeJidToPhone(jid) ?? normalizeJidToPhone(altJid) ?? normalizeJidBase(jid)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({ jid, altJid, name });
    }
    return results;
  }

  private async fetchGroupMetadata(chatJid: string): Promise<GroupMetadata | null> {
    if (!chatJid.endsWith('@g.us') || !this.sock || this.state !== 'open') return null;
    const cached = this.groupCache.get(chatJid);
    if (cached && Date.now() - cached.fetchedAtMs < GROUP_META_TTL_MS) {
      return cached.data;
    }
    try {
      const data = await this.sock.groupMetadata(chatJid);
      this.groupCache.set(chatJid, { data, fetchedAtMs: Date.now() });
      return data;
    } catch (err) {
      this.logger.debug({ err, chatJid }, 'Failed to fetch group metadata');
      return null;
    }
  }

  async getGroupInfo(chatJid: string): Promise<{
    name: string;
    botIsAdmin: boolean;
    adminJids: string[];
    adminPhones: string[];
  } | null> {
    const meta = await this.fetchGroupMetadata(chatJid);
    if (!meta) return null;

    const bot = this.getBotIdentities();
    const botSet = new Set<string>();
    if (bot.jid) botSet.add(bot.jid);
    if (bot.lid) botSet.add(bot.lid);
    const botPhone = normalizeJidToPhone(bot.jid);
    if (botPhone) botSet.add(botPhone);

    const adminJids: string[] = [];
    const adminPhones: string[] = [];
    let botIsAdmin = false;

    for (const p of meta.participants) {
      const isAdmin = p.admin === 'admin' || p.admin === 'superadmin';
      const pBase = normalizeJid(p.id);
      const pPhone = normalizeJidToPhone(pBase);
      const pAlt = normalizeJid((p as { phoneNumber?: string; jid?: string }).phoneNumber ?? (p as { jid?: string }).jid);
      const pAltPhone = normalizeJidToPhone(pAlt);

      if (isAdmin) {
        if (pBase) adminJids.push(pBase);
        if (pPhone) adminPhones.push(pPhone);
        if (pAltPhone && pAltPhone !== pPhone) adminPhones.push(pAltPhone);
        if (
          (pBase && botSet.has(pBase)) ||
          (pPhone && botSet.has(pPhone)) ||
          (pAlt && botSet.has(pAlt)) ||
          (pAltPhone && botSet.has(pAltPhone))
        ) {
          botIsAdmin = true;
        }
      }
    }

    return {
      name: meta.subject || chatJid,
      botIsAdmin,
      adminJids: [...new Set(adminJids)],
      adminPhones: [...new Set(adminPhones)],
    };
  }

  async isWaGroupAdmin(chatJid: string, candidateJids: string[]): Promise<boolean> {
    const info = await this.getGroupInfo(chatJid);
    if (!info) return false;
    const adminSet = new Set<string>([...info.adminJids, ...info.adminPhones]);
    for (const c of candidateJids) {
      const base = normalizeJid(c);
      const digits = normalizeJidToPhone(base);
      if ((base && adminSet.has(base)) || (digits && adminSet.has(digits))) {
        return true;
      }
    }
    return false;
  }

  wasSentByBot(messageId: string | null | undefined): boolean {
    if (!messageId) return false;
    return this.botSentIds.has(messageId);
  }

  private trackBotSentId(messageId: string | null | undefined): void {
    if (!messageId) return;
    this.botSentIds.add(messageId);
    if (this.botSentIds.size > 1000) {
      const first = this.botSentIds.values().next().value;
      if (first) this.botSentIds.delete(first);
    }
  }

  private async sendFormattedMessage(
    chatJid: string,
    text: string,
    extra: { mentions?: string[]; edit?: WAMessage['key'] } = {},
    quoted?: WAMessage,
  ): Promise<WAMessage | undefined> {
    const sock = this.requireOpenSocket();
    const formattedText = this.outgoingFormatter ? this.outgoingFormatter(text) : text;
    const content: { text: string; mentions?: string[]; edit?: WAMessage['key'] } = {
      text: formattedText,
    };
    if (extra.mentions && extra.mentions.length > 0) {
      content.mentions = extra.mentions;
    }
    if (extra.edit) {
      content.edit = extra.edit;
    }
    const sent = await sock.sendMessage(chatJid, content, quoted ? { quoted } : undefined);
    if (sent) {
      this.trackBotSentId(sent.key?.id);
      this.storeMessage(sent);
    }
    return sent;
  }

  async sendText(
    chatJid: string,
    text: string,
    options?: { quoted?: WAMessage; mentions?: string[] },
  ): Promise<WAMessage | undefined> {
    return this.sendFormattedMessage(chatJid, text, { mentions: options?.mentions }, options?.quoted);
  }

  async editText(
    chatJid: string,
    key: WAMessage['key'],
    text: string,
  ): Promise<WAMessage | undefined> {
    return this.sendFormattedMessage(chatJid, text, { edit: key });
  }

  async react(
    chatJid: string,
    key: WAMessage['key'],
    emoji: string,
  ): Promise<void> {
    if (!this.sock || this.state !== 'open') return;
    try {
      await this.sock.sendMessage(chatJid, {
        react: { text: emoji, key },
      });
    } catch {
      // non-fatal best-effort feedback
    }
  }

  async deleteMessage(
    chatJid: string,
    key: { id: string; participant?: string | null; fromMe?: boolean },
  ): Promise<void> {
    const sock = this.requireOpenSocket();
    await sock.sendMessage(chatJid, {
      delete: {
        remoteJid: chatJid,
        id: key.id,
        fromMe: Boolean(key.fromMe),
        participant: key.participant ?? undefined,
      },
    });
  }

  async setTyping(chatJid: string, active: boolean): Promise<void> {
    if (!this.sock || this.state !== 'open') return;
    try {
      await this.sock.sendPresenceUpdate(active ? 'composing' : 'paused', chatJid);
    } catch {
      // non-fatal
    }
  }

  async getGroupInviteInfo(inviteLinkOrCode: string): Promise<{
    code: string;
    jid: string;
    subject: string;
    description: string | null;
    size: number | null;
    creation: number | null;
  }> {
    const sock = this.requireOpenSocket();
    const code = extractInviteCode(inviteLinkOrCode);
    const meta = await sock.groupGetInviteInfo(code);
    return {
      code,
      jid: meta.id,
      subject: meta.subject || meta.id,
      description: meta.desc ?? null,
      size: typeof meta.size === 'number' ? meta.size : meta.participants?.length ?? null,
      creation: typeof meta.creation === 'number' ? meta.creation * 1000 : null,
    };
  }

  async joinGroupByInvite(inviteLinkOrCode: string): Promise<{
    code: string;
    jid: string;
    name: string;
    botIsAdmin: boolean;
  }> {
    const sock = this.requireOpenSocket();
    const code = extractInviteCode(inviteLinkOrCode);
    const jid = await sock.groupAcceptInvite(code);
    if (!jid) {
      throw new Error('Failed to join group (WhatsApp did not return a group JID).');
    }
    this.groupCache.delete(jid);
    const info = await this.getGroupInfo(jid);
    return {
      code,
      jid,
      name: info?.name || jid,
      botIsAdmin: info?.botIsAdmin ?? false,
    };
  }
}
