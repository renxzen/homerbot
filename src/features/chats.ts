import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { ChatRecord, ChatType, DeleteMode, RespondMode } from '../types.js';
import { normalizePhoneDigits, phoneNumberSchema } from './validation.js';

interface ChatRow {
  jid: string;
  name: string;
  chat_type: ChatType;
  respond_mode: RespondMode;
  moderate_enabled: number;
  moderation_mode: DeleteMode | null;
  delete_warning_text: string | null;
  confirm_timeout_minutes: number | null;
  admin_numbers_json: string;
  allowed_reply_numbers_json: string | null;
  memory_writer_numbers_json: string;
  trust_wa_group_admins: number;
  system_prompt_override: string | null;
  use_global_memories: number;
  bot_is_admin: number;
  message_count: number;
  last_message_at_ms: number | null;
  created_at_ms: number;
  updated_at_ms: number;
}

function parsePhoneListJson(raw: string | null | undefined): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((v) => normalizePhoneDigits(String(v))).filter(Boolean);
    }
  } catch {
    // ignore malformed JSON
  }
  return null;
}

function mapRow(row: ChatRow): ChatRecord {
  const adminNumbers = parsePhoneListJson(row.admin_numbers_json) ?? [];
  const allowedReplyNumbers = parsePhoneListJson(row.allowed_reply_numbers_json);
  const memoryWriterNumbers = parsePhoneListJson(row.memory_writer_numbers_json) ?? [];

  return {
    jid: row.jid,
    name: row.name,
    chatType: row.chat_type,
    respondMode: row.respond_mode,
    moderateEnabled: Boolean(row.moderate_enabled),
    moderationMode: row.moderation_mode,
    deleteWarningText: row.delete_warning_text,
    confirmTimeoutMinutes: row.confirm_timeout_minutes,
    adminNumbers,
    allowedReplyNumbers,
    memoryWriterNumbers,
    trustWaGroupAdmins: Boolean(row.trust_wa_group_admins),
    systemPromptOverride: row.system_prompt_override,
    useGlobalMemories: Boolean(row.use_global_memories),
    botIsAdmin: Boolean(row.bot_is_admin),
    messageCount: row.message_count,
    lastMessageAtMs: row.last_message_at_ms,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

export const chatUpdateSchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    respondMode: z.enum(['disabled', 'commands_only', 'mention_only', 'always']).optional(),
    moderateEnabled: z.boolean().optional(),
    moderationMode: z.enum(['silent', 'notify', 'confirm']).nullable().optional(),
    deleteWarningText: z.string().max(500).nullable().optional(),
    confirmTimeoutMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    adminNumbers: z.array(phoneNumberSchema).max(50).optional(),
    allowedReplyNumbers: z.array(phoneNumberSchema).max(200).nullable().optional(),
    memoryWriterNumbers: z.array(phoneNumberSchema).max(200).optional(),
    trustWaGroupAdmins: z.boolean().optional(),
    systemPromptOverride: z.string().max(4000).nullable().optional(),
    useGlobalMemories: z.boolean().optional(),
  })
  .strict();

export const chatCreateSchema = z
  .object({
    jid: z
      .string()
      .trim()
      .min(5)
      .max(120)
      .refine((j) => j.includes('@'), 'JID must include domain (e.g. @g.us or @s.whatsapp.net)'),
    name: z.string().trim().max(120).optional().default(''),
    chatType: z.enum(['dm', 'group']).optional(),
    respondMode: z.enum(['disabled', 'commands_only', 'mention_only', 'always']).optional(),
    moderateEnabled: z.boolean().optional(),
  })
  .strict();

export class ChatsStore {
  constructor(private readonly db: Db) {}

  get(jid: string): ChatRecord | null {
    const row = this.db.prepare('SELECT * FROM chats WHERE jid = ?').get(jid) as ChatRow | undefined;
    return row ? mapRow(row) : null;
  }

  list(): ChatRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM chats ORDER BY COALESCE(last_message_at_ms, created_at_ms) DESC')
      .all() as ChatRow[];
    return rows.map(mapRow);
  }

  recordActivity(params: {
    jid: string;
    name?: string;
    chatType: ChatType;
    botIsAdmin?: boolean;
    defaultRespondMode: RespondMode;
    timestampMs?: number;
  }): { chat: ChatRecord; isNew: boolean } {
    const existing = this.get(params.jid);
    const now = Date.now();
    const ts = params.timestampMs ?? now;

    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO chats (
            jid, name, chat_type, respond_mode, moderate_enabled, bot_is_admin,
            message_count, last_message_at_ms, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, 0, ?, 1, ?, ?, ?)`,
        )
        .run(
          params.jid,
          params.name?.trim() || params.jid,
          params.chatType,
          params.defaultRespondMode,
          params.botIsAdmin ? 1 : 0,
          ts,
          now,
          now,
        );
      return { chat: this.get(params.jid)!, isNew: true };
    }

    const nextName =
      params.name && params.name.trim() && (existing.name === existing.jid || params.chatType === 'group')
        ? params.name.trim()
        : existing.name;

    const nextBotIsAdmin =
      params.botIsAdmin !== undefined ? (params.botIsAdmin ? 1 : 0) : existing.botIsAdmin ? 1 : 0;

    this.db
      .prepare(
        `UPDATE chats
         SET name = ?, bot_is_admin = ?, message_count = message_count + 1,
             last_message_at_ms = ?, updated_at_ms = ?
         WHERE jid = ?`,
      )
      .run(nextName, nextBotIsAdmin, ts, now, params.jid);

    return { chat: this.get(params.jid)!, isNew: false };
  }

  create(input: z.input<typeof chatCreateSchema>): ChatRecord {
    const parsed = chatCreateSchema.parse(input);
    const chatType: ChatType = parsed.chatType ?? (parsed.jid.endsWith('@g.us') ? 'group' : 'dm');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO chats (
          jid, name, chat_type, respond_mode, moderate_enabled, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.jid,
        parsed.name || parsed.jid,
        chatType,
        parsed.respondMode ?? 'disabled',
        parsed.moderateEnabled ? 1 : 0,
        now,
        now,
      );
    return this.get(parsed.jid)!;
  }

  update(jid: string, patch: z.input<typeof chatUpdateSchema>): ChatRecord | null {
    const existing = this.get(jid);
    if (!existing) return null;
    const validated = chatUpdateSchema.parse(patch);

    const next: ChatRecord = {
      ...existing,
      name: validated.name ?? existing.name,
      respondMode: validated.respondMode ?? existing.respondMode,
      moderateEnabled: validated.moderateEnabled ?? existing.moderateEnabled,
      moderationMode:
        validated.moderationMode !== undefined ? validated.moderationMode : existing.moderationMode,
      deleteWarningText:
        validated.deleteWarningText !== undefined
          ? validated.deleteWarningText
          : existing.deleteWarningText,
      confirmTimeoutMinutes:
        validated.confirmTimeoutMinutes !== undefined
          ? validated.confirmTimeoutMinutes
          : existing.confirmTimeoutMinutes,
      adminNumbers:
        validated.adminNumbers !== undefined ? validated.adminNumbers : existing.adminNumbers,
      allowedReplyNumbers:
        validated.allowedReplyNumbers !== undefined
          ? validated.allowedReplyNumbers
          : existing.allowedReplyNumbers,
      memoryWriterNumbers:
        validated.memoryWriterNumbers !== undefined
          ? validated.memoryWriterNumbers
          : existing.memoryWriterNumbers,
      trustWaGroupAdmins:
        validated.trustWaGroupAdmins !== undefined
          ? validated.trustWaGroupAdmins
          : existing.trustWaGroupAdmins,
      systemPromptOverride:
        validated.systemPromptOverride !== undefined
          ? validated.systemPromptOverride
          : existing.systemPromptOverride,
      useGlobalMemories:
        validated.useGlobalMemories !== undefined
          ? validated.useGlobalMemories
          : existing.useGlobalMemories,
      updatedAtMs: Date.now(),
    };

    this.db
      .prepare(
        `UPDATE chats SET
          name = ?, respond_mode = ?, moderate_enabled = ?, moderation_mode = ?,
          delete_warning_text = ?, confirm_timeout_minutes = ?, admin_numbers_json = ?,
          allowed_reply_numbers_json = ?, memory_writer_numbers_json = ?,
          trust_wa_group_admins = ?, system_prompt_override = ?, use_global_memories = ?,
          updated_at_ms = ?
         WHERE jid = ?`,
      )
      .run(
        next.name,
        next.respondMode,
        next.moderateEnabled ? 1 : 0,
        next.moderationMode,
        next.deleteWarningText,
        next.confirmTimeoutMinutes,
        JSON.stringify([...new Set(next.adminNumbers)]),
        next.allowedReplyNumbers !== null
          ? JSON.stringify([...new Set(next.allowedReplyNumbers)])
          : null,
        JSON.stringify([...new Set(next.memoryWriterNumbers)]),
        next.trustWaGroupAdmins ? 1 : 0,
        next.systemPromptOverride,
        next.useGlobalMemories ? 1 : 0,
        next.updatedAtMs,
        jid,
      );

    return this.get(jid);
  }

  delete(jid: string): boolean {
    const info = this.db.prepare('DELETE FROM chats WHERE jid = ?').run(jid);
    return info.changes > 0;
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM chats').get() as { count: number };
    return row.count;
  }

  countEnabled(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM chats WHERE respond_mode != 'disabled' OR moderate_enabled = 1`,
      )
      .get() as { count: number };
    return row.count;
  }
}
