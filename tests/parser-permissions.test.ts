import { describe, it, expect, vi } from 'vitest';
import type { WAMessage, proto } from '@whiskeysockets/baileys';
import {
  unwrapMessage,
  extractText,
  normalizeJidToPhone,
  jidMatchesIdentity,
  parseIncomingMessage,
} from '../src/wa/parser.js';
import {
  isGlobalBotAdmin,
  isConfiguredGroupAdmin,
  canModerateChat,
  canManageChatData,
  isExemptFromModeration,
  extractSenderPhone,
  type GroupAdminLookup,
} from '../src/wa/permissions.js';
import type { ChatRecord } from '../src/types.js';

function makeChat(overrides: Partial<ChatRecord> = {}): ChatRecord {
  const now = Date.now();
  return {
    jid: '120363000000000001@g.us',
    name: 'Test Group',
    chatType: 'group',
    respondMode: 'mention_only',
    moderateEnabled: true,
    moderationMode: 'silent',
    deleteWarningText: null,
    confirmTimeoutMinutes: null,
    adminNumbers: [],
    trustWaGroupAdmins: true,
    systemPromptOverride: null,
    useGlobalMemories: true,
    botIsAdmin: true,
    messageCount: 0,
    lastMessageAtMs: null,
    createdAtMs: now,
    updatedAtMs: now,
    ...overrides,
  };
}

describe('unwrapMessage & extractText', () => {
  it('handles null and undefined messages', () => {
    expect(unwrapMessage(null)).toBeNull();
    expect(unwrapMessage(undefined)).toBeNull();
    expect(extractText(null)).toBe('');
    expect(extractText(undefined)).toBe('');
  });

  it('extracts text from conversation', () => {
    const msg: proto.IMessage = { conversation: 'hello world' };
    expect(unwrapMessage(msg)).toEqual(msg);
    expect(extractText(msg)).toBe('hello world');
  });

  it('extracts text from extendedTextMessage', () => {
    const msg: proto.IMessage = {
      extendedTextMessage: { text: 'extended reply text' },
    };
    expect(extractText(msg)).toBe('extended reply text');
  });

  it('extracts caption from imageMessage', () => {
    const msg: proto.IMessage = {
      imageMessage: { caption: 'photo caption', mimetype: 'image/jpeg' },
    };
    expect(extractText(msg)).toBe('photo caption');
  });

  it('unwraps ephemeralMessage', () => {
    const inner: proto.IMessage = { conversation: 'disappearing text' };
    const msg: proto.IMessage = { ephemeralMessage: { message: inner } };
    expect(unwrapMessage(msg)).toEqual(inner);
    expect(extractText(msg)).toBe('disappearing text');
  });

  it('unwraps viewOnceMessageV2', () => {
    const inner: proto.IMessage = {
      imageMessage: { caption: 'view once caption', mimetype: 'image/png' },
    };
    const msg: proto.IMessage = { viewOnceMessageV2: { message: inner } };
    expect(unwrapMessage(msg)).toEqual(inner);
    expect(extractText(msg)).toBe('view once caption');
  });

  it('unwraps nested ephemeralMessage wrapping viewOnceMessageV2', () => {
    const inner: proto.IMessage = { extendedTextMessage: { text: 'nested secret' } };
    const msg: proto.IMessage = {
      ephemeralMessage: {
        message: {
          viewOnceMessageV2: { message: inner },
        },
      },
    };
    expect(unwrapMessage(msg)).toEqual(inner);
    expect(extractText(msg)).toBe('nested secret');
  });
});

describe('normalizeJidToPhone', () => {
  it('normalizes @s.whatsapp.net JIDs', () => {
    expect(normalizeJidToPhone('51987654321@s.whatsapp.net')).toBe('51987654321');
    expect(normalizeJidToPhone('51987654321@c.us')).toBe('51987654321');
  });

  it('strips device suffixes like :12', () => {
    expect(normalizeJidToPhone('51987654321:12@s.whatsapp.net')).toBe('51987654321');
    expect(normalizeJidToPhone('51987654321:0@s.whatsapp.net')).toBe('51987654321');
    expect(normalizeJidToPhone('51987654321:3')).toBe('51987654321');
  });

  it('returns null for @lid and @g.us JIDs', () => {
    expect(normalizeJidToPhone('12345678901234@lid')).toBeNull();
    expect(normalizeJidToPhone('12345678901234:5@lid')).toBeNull();
    expect(normalizeJidToPhone('120363000000000001@g.us')).toBeNull();
    expect(normalizeJidToPhone('status@broadcast')).toBeNull();
  });

  it('handles empty, null, undefined, and non-digit inputs', () => {
    expect(normalizeJidToPhone(null)).toBeNull();
    expect(normalizeJidToPhone(undefined)).toBeNull();
    expect(normalizeJidToPhone('')).toBeNull();
    expect(normalizeJidToPhone('   ')).toBeNull();
    expect(normalizeJidToPhone('abc@s.whatsapp.net')).toBeNull();
  });

  it('matches bot identities across device suffixes and LIDs', () => {
    const identities = new Set(['51999111222@s.whatsapp.net', '51999111222', '9988776655@lid']);
    expect(jidMatchesIdentity('51999111222:12@s.whatsapp.net', identities)).toBe(true);
    expect(jidMatchesIdentity('9988776655:1@lid', identities)).toBe(true);
    expect(jidMatchesIdentity('51900000000@s.whatsapp.net', identities)).toBe(false);
  });
});

describe('parseIncomingMessage', () => {
  const botIdentities = {
    jid: '51999111222:4@s.whatsapp.net',
    lid: '9988776655:0@lid',
  };

  it('returns null when remoteJid or id is missing', () => {
    expect(parseIncomingMessage({ key: { id: 'abc' } } as WAMessage, botIdentities)).toBeNull();
    expect(
      parseIncomingMessage({ key: { remoteJid: '51911111111@s.whatsapp.net' } } as WAMessage, botIdentities),
    ).toBeNull();
  });

  it('detects mentions of the bot in a group (both phone JID and LID)', () => {
    const rawByPhone: WAMessage = {
      key: {
        remoteJid: '120363000000000001@g.us',
        id: 'MSG1',
        fromMe: false,
        participant: '51912345678@s.whatsapp.net',
      },
      pushName: 'Alice',
      messageTimestamp: 1700000000,
      message: {
        extendedTextMessage: {
          text: '@bot hi there',
          contextInfo: {
            mentionedJid: ['51999111222@s.whatsapp.net'],
          },
        },
      },
    };
    const parsedPhone = parseIncomingMessage(rawByPhone, botIdentities);
    expect(parsedPhone).not.toBeNull();
    expect(parsedPhone!.chatType).toBe('group');
    expect(parsedPhone!.isBotMentioned).toBe(true);
    expect(parsedPhone!.isReplyToBot).toBe(false);
    expect(parsedPhone!.senderName).toBe('Alice');
    expect(parsedPhone!.timestampMs).toBe(1700000000 * 1000);
    expect(parsedPhone!.isStatusBroadcast).toBe(false);

    const rawByLid: WAMessage = {
      key: {
        remoteJid: '120363000000000001@g.us',
        id: 'MSG2',
        fromMe: false,
        participant: '51912345678@s.whatsapp.net',
      },
      message: {
        extendedTextMessage: {
          text: '@bot lid ping',
          contextInfo: {
            mentionedJid: ['9988776655:2@lid'],
          },
        },
      },
    };
    const parsedLid = parseIncomingMessage(rawByLid, botIdentities);
    expect(parsedLid!.isBotMentioned).toBe(true);
  });

  it('detects replies to the bot and extracts quoted text and quoted image', () => {
    const raw: WAMessage = {
      key: {
        remoteJid: '120363000000000001@g.us',
        id: 'MSG3',
        fromMe: false,
        participant: '51912345678@s.whatsapp.net',
      },
      message: {
        extendedTextMessage: {
          text: 'what is in this picture?',
          contextInfo: {
            stanzaId: 'QUOTED_ID_1',
            participant: '51999111222:1@s.whatsapp.net',
            quotedMessage: {
              imageMessage: {
                caption: 'receipt photo',
                mimetype: 'image/jpeg',
              },
            },
          },
        },
      },
    };

    const parsed = parseIncomingMessage(raw, botIdentities);
    expect(parsed!.isReplyToBot).toBe(true);
    expect(parsed!.isBotMentioned).toBe(false);
    expect(parsed!.quotedMessageId).toBe('QUOTED_ID_1');
    expect(parsed!.quotedText).toBe('receipt photo');
    expect(parsed!.hasImage).toBe(false);
    expect(parsed!.hasQuotedImage).toBe(true);
    expect(parsed!.quotedImageMimeType).toBe('image/jpeg');
  });

  it('detects attached image and its mimetype inside ephemeral wrapper', () => {
    const raw: WAMessage = {
      key: {
        remoteJid: '51912345678@s.whatsapp.net',
        id: 'MSG4',
        fromMe: false,
      },
      message: {
        ephemeralMessage: {
          message: {
            imageMessage: {
              caption: 'check this',
              mimetype: 'image/png',
            },
          },
        },
      },
    };

    const parsed = parseIncomingMessage(raw, botIdentities);
    expect(parsed!.chatType).toBe('dm');
    expect(parsed!.text).toBe('check this');
    expect(parsed!.hasImage).toBe(true);
    expect(parsed!.imageMimeType).toBe('image/png');
    expect(parsed!.hasQuotedImage).toBe(false);
  });

  it('flags status@broadcast messages', () => {
    const raw: WAMessage = {
      key: {
        remoteJid: 'status@broadcast',
        id: 'STATUS1',
        fromMe: false,
        participant: '51912345678@s.whatsapp.net',
      },
      message: { conversation: 'my status update' },
    };

    const parsed = parseIncomingMessage(raw, botIdentities);
    expect(parsed!.isStatusBroadcast).toBe(true);
    expect(parsed!.text).toBe('my status update');
  });

  it('falls back to participantAlt when sender is an LID', () => {
    const raw: WAMessage = {
      key: {
        remoteJid: '120363000000000001@g.us',
        id: 'MSG5',
        fromMe: false,
        participant: '555555555@lid',
        participantAlt: '51944445555@s.whatsapp.net',
      } as WAMessage['key'],
      message: { conversation: 'hey' },
    };

    const parsed = parseIncomingMessage(raw, botIdentities);
    expect(parsed!.senderJid).toBe('555555555@lid');
    expect(parsed!.senderAltJid).toBe('51944445555@s.whatsapp.net');
    expect(parsed!.senderName).toBe('51944445555');
  });
});

describe('permission hierarchy', () => {
  const globalAdmin = '51911111111';
  const groupAdmin = '51922222222';
  const waAdmin = '51933333333';
  const member = '51944444444';

  const makeLookup = (adminPhones: string[]): GroupAdminLookup => ({
    isWaGroupAdmin: vi.fn(async (_chatJid: string, candidates: string[]) =>
      candidates.some((j) => {
        const phone = normalizeJidToPhone(j);
        return phone !== null && adminPhones.includes(phone);
      }),
    ),
  });

  it('extractSenderPhone falls back from LID to alt JID', () => {
    expect(extractSenderPhone('1234@lid', '51922222222:1@s.whatsapp.net')).toBe('51922222222');
    expect(extractSenderPhone('1234@lid', null)).toBeNull();
  });

  it('grants global bot admin full privileges (including fromMe)', async () => {
    const chat = makeChat({ adminNumbers: [], trustWaGroupAdmins: false });
    const lookup = makeLookup([]);

    const ctx = {
      globalAdminNumbers: ['+51 911-111-111'],
      chat,
      senderJid: `${globalAdmin}:7@s.whatsapp.net`,
    };
    expect(isGlobalBotAdmin(ctx)).toBe(true);
    expect(isConfiguredGroupAdmin(chat, ctx.senderJid)).toBe(false);
    expect(canManageChatData(ctx)).toBe(true);
    expect(await canModerateChat(ctx, lookup)).toBe(true);
    expect(await isExemptFromModeration(ctx, lookup)).toBe(true);
    expect(lookup.isWaGroupAdmin).not.toHaveBeenCalled();

    const selfCtx = {
      globalAdminNumbers: [],
      chat,
      senderJid: `${member}@s.whatsapp.net`,
      fromMe: true,
    };
    expect(isGlobalBotAdmin(selfCtx)).toBe(true);
    expect(await isExemptFromModeration(selfCtx, lookup)).toBe(true);
  });

  it('grants per-group configured admin moderation and chat data management, not global admin', async () => {
    const chat = makeChat({ adminNumbers: [groupAdmin], trustWaGroupAdmins: false });
    const lookup = makeLookup([]);

    const ctx = {
      globalAdminNumbers: [globalAdmin],
      chat,
      senderJid: '9999999@lid',
      senderAltJid: `${groupAdmin}@s.whatsapp.net`,
    };
    expect(isGlobalBotAdmin(ctx)).toBe(false);
    expect(isConfiguredGroupAdmin(chat, ctx.senderJid, ctx.senderAltJid)).toBe(true);
    expect(canManageChatData(ctx)).toBe(true);
    expect(await canModerateChat(ctx, lookup)).toBe(true);
    expect(await isExemptFromModeration(ctx, lookup)).toBe(true);
    expect(lookup.isWaGroupAdmin).not.toHaveBeenCalled();
  });

  it('allows WA group admin to moderate only when trustWaGroupAdmins is true, and never manage chat data', async () => {
    const lookup = makeLookup([waAdmin]);

    const trustedChat = makeChat({ adminNumbers: [], trustWaGroupAdmins: true });
    const trustedCtx = {
      globalAdminNumbers: [globalAdmin],
      chat: trustedChat,
      senderJid: `${waAdmin}@s.whatsapp.net`,
    };
    expect(isGlobalBotAdmin(trustedCtx)).toBe(false);
    expect(isConfiguredGroupAdmin(trustedChat, trustedCtx.senderJid)).toBe(false);
    expect(canManageChatData(trustedCtx)).toBe(false);
    expect(await canModerateChat(trustedCtx, lookup)).toBe(true);
    expect(await isExemptFromModeration(trustedCtx, lookup)).toBe(true);
    expect(lookup.isWaGroupAdmin).toHaveBeenCalledTimes(2);

    const untrustedChat = makeChat({ adminNumbers: [], trustWaGroupAdmins: false });
    const untrustedCtx = {
      globalAdminNumbers: [globalAdmin],
      chat: untrustedChat,
      senderJid: `${waAdmin}@s.whatsapp.net`,
    };
    expect(await canModerateChat(untrustedCtx, lookup)).toBe(false);
    expect(await isExemptFromModeration(untrustedCtx, lookup)).toBe(false);
    expect(lookup.isWaGroupAdmin).toHaveBeenCalledTimes(2);
  });

  it('denies regular member all admin/moderation capabilities', async () => {
    const chat = makeChat({ adminNumbers: [groupAdmin], trustWaGroupAdmins: true });
    const lookup = makeLookup([waAdmin]);
    const ctx = {
      globalAdminNumbers: [globalAdmin],
      chat,
      senderJid: `${member}@s.whatsapp.net`,
    };

    expect(isGlobalBotAdmin(ctx)).toBe(false);
    expect(isConfiguredGroupAdmin(chat, ctx.senderJid)).toBe(false);
    expect(canManageChatData(ctx)).toBe(false);
    expect(await canModerateChat(ctx, lookup)).toBe(false);
    expect(await isExemptFromModeration(ctx, lookup)).toBe(false);
  });
});
