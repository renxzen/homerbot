import { describe, expect, it } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { openDatabase } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { SettingsStore } from '../src/features/settings.js';
import { ChatsStore } from '../src/features/chats.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import { ActivityStore } from '../src/features/activity.js';
import { canWriteChatMemory, isAllowedToReply } from '../src/wa/permissions.js';
import { formatBotReply } from '../src/wa/client.js';
import { executeTool } from '../src/llm/tools.js';
import { MessageRouter } from '../src/bot/router.js';

function makeGroupMsg(chatJid: string, senderJid: string, id: string, text: string): WAMessage {
  return {
    key: { remoteJid: chatJid, id, fromMe: false, participant: senderJid },
    pushName: 'User',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: text },
  } as WAMessage;
}

describe('Reply whitelist, memory writers whitelist, and HOMERBOT prefix', () => {
  it('formatBotReply prepends prefix when enabled and avoids double-prefixing', () => {
    expect(
      formatBotReply('Hello!', { reply_prefix_enabled: true, reply_prefix_text: 'HOMERBOT:' }),
    ).toBe('HOMERBOT: Hello!');
    expect(
      formatBotReply('HOMERBOT: Hello!', { reply_prefix_enabled: true, reply_prefix_text: 'HOMERBOT:' }),
    ).toBe('HOMERBOT: Hello!');
    expect(
      formatBotReply('homerbot: Hello!', { reply_prefix_enabled: true, reply_prefix_text: 'HOMERBOT:' }),
    ).toBe('homerbot: Hello!');
    expect(
      formatBotReply('Hello!', { reply_prefix_enabled: false, reply_prefix_text: 'HOMERBOT:' }),
    ).toBe('Hello!');
  });

  it('seeds migration v5 defaults for whitelists and HOMERBOT prefix', () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-v5-test' });
    const s = new SettingsStore(db, cfg).get();
    expect(s.allowed_reply_numbers).toEqual([]);
    expect(s.memory_writer_numbers).toEqual([]);
    expect(s.reply_prefix_enabled).toBe(true);
    expect(s.reply_prefix_text).toBe('HOMERBOT:');
    db.close();
  });

  it('isAllowedToReply enforces global whitelist, per-chat override, and admin bypass', () => {
    const db = openDatabase(':memory:');
    const chats = new ChatsStore(db);
    const chat = chats.create({ jid: '100@g.us', name: 'Test', chatType: 'group', respondMode: 'always' });

    // Empty whitelist -> everyone allowed
    expect(
      isAllowedToReply({
        globalAdminNumbers: ['51900000001'],
        globalAllowedReplyNumbers: [],
        chat,
        senderJid: '51999999999@s.whatsapp.net',
      }),
    ).toBe(true);

    // Global whitelist set -> blocks strangers, allows listed & admins & fromMe
    expect(
      isAllowedToReply({
        globalAdminNumbers: ['51900000001'],
        globalAllowedReplyNumbers: ['51922222222'],
        chat,
        senderJid: '51999999999@s.whatsapp.net',
      }),
    ).toBe(false);
    expect(
      isAllowedToReply({
        globalAdminNumbers: ['51900000001'],
        globalAllowedReplyNumbers: ['51922222222'],
        chat,
        senderJid: '51922222222@s.whatsapp.net',
      }),
    ).toBe(true);
    expect(
      isAllowedToReply({
        globalAdminNumbers: ['51900000001'],
        globalAllowedReplyNumbers: ['51922222222'],
        chat,
        senderJid: '51900000001@s.whatsapp.net',
      }),
    ).toBe(true);
    expect(
      isAllowedToReply({
        globalAdminNumbers: ['51900000001'],
        globalAllowedReplyNumbers: ['51922222222'],
        chat,
        senderJid: '51999999999@s.whatsapp.net',
        fromMe: true,
      }),
    ).toBe(true);

    // Per-chat override supersedes global whitelist
    const updatedChat = chats.update('100@g.us', { allowedReplyNumbers: ['51933333333'] })!;
    expect(
      isAllowedToReply({
        globalAdminNumbers: [],
        globalAllowedReplyNumbers: ['51922222222'],
        chat: updatedChat,
        senderJid: '51922222222@s.whatsapp.net',
      }),
    ).toBe(false);
    expect(
      isAllowedToReply({
        globalAdminNumbers: [],
        globalAllowedReplyNumbers: ['51922222222'],
        chat: updatedChat,
        senderJid: '51933333333@s.whatsapp.net',
      }),
    ).toBe(true);
    db.close();
  });

  it('canWriteChatMemory lets whitelisted memory writers save chat memories only', async () => {
    const db = openDatabase(':memory:');
    const chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const chat = chats.update(
      chats.create({ jid: '200@g.us', name: 'Home', chatType: 'group' }).jid,
      { memoryWriterNumbers: ['51944444444'] },
    )!;

    expect(
      canWriteChatMemory({
        globalAdminNumbers: [],
        globalMemoryWriterNumbers: [],
        chat,
        senderJid: '51944444444@s.whatsapp.net',
      }),
    ).toBe(true);
    expect(
      canWriteChatMemory({
        globalAdminNumbers: [],
        globalMemoryWriterNumbers: ['51955555555'],
        chat,
        senderJid: '51955555555@s.whatsapp.net',
      }),
    ).toBe(true);
    expect(
      canWriteChatMemory({
        globalAdminNumbers: [],
        globalMemoryWriterNumbers: [],
        chat,
        senderJid: '51988888888@s.whatsapp.net',
      }),
    ).toBe(false);

    const ctx = {
      chatJid: '200@g.us',
      senderJid: '51944444444@s.whatsapp.net',
      senderName: 'Friend',
      timezone: 'America/Lima',
      isGlobalAdmin: false,
      canManageChatData: false,
      canWriteChatMemory: true,
      canModerateChat: false,
      useGlobalMemories: true,
    };

    const okChat = JSON.parse(
      await executeTool(
        'save_memory',
        JSON.stringify({ content: 'Pizza night is Friday', scope: 'chat' }),
        ctx,
        { memories, reminders, moderation },
      ),
    ) as { ok?: boolean; memory?: { scope: string } };
    expect(okChat.ok).toBe(true);
    expect(okChat.memory?.scope).toBe('200@g.us');

    const deniedGlobal = JSON.parse(
      await executeTool(
        'save_memory',
        JSON.stringify({ content: 'Global fact', scope: 'global' }),
        ctx,
        { memories, reminders, moderation },
      ),
    ) as { error?: string };
    expect(deniedGlobal.error).toMatch(/global admins/i);

    const deniedDelete = JSON.parse(
      await executeTool(
        'delete_memory',
        JSON.stringify({ id: 1 }),
        ctx,
        { memories, reminders, moderation },
      ),
    ) as { error?: string };
    expect(deniedDelete.error).toMatch(/permission denied/i);
    db.close();
  });

  it('MessageRouter ignores non-whitelisted replies while still running moderation on them', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-wl-router' });
    const settings = new SettingsStore(db, cfg);
    settings.update({ allowed_reply_numbers: ['51922222222'] });
    const chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const activity = new ActivityStore(db);

    const chatJid = '300@g.us';
    chats.create({ jid: chatJid, name: 'WL Group', chatType: 'group', respondMode: 'commands_only', moderateEnabled: true });
    moderation.createRule({ chatJid, pattern: 'badword', mode: 'silent' });

    const sent: string[] = [];
    const deleted: string[] = [];
    const waStub = {
      getBotIdentities: () => ({ jid: '51999999999@s.whatsapp.net', lid: null }),
      wasSentByBot: () => false,
      getGroupInfo: async () => ({ name: 'WL Group', botIsAdmin: true, adminJids: [], adminPhones: [] }),
      isWaGroupAdmin: async () => false,
      sendText: async (_j: string, text: string) => {
        sent.push(text);
        return undefined;
      },
      deleteMessage: async (_j: string, key: { id: string }) => {
        deleted.push(key.id);
      },
      setTyping: async () => undefined,
    };

    const router = new MessageRouter({
      wa: waStub as never,
      settings,
      chats,
      memories,
      reminders,
      moderation,
      activity,
      agent: {} as never,
      logger: createLogger('silent'),
    });

    // Non-whitelisted user gets NO reply to !ping
    await router.handleIncoming(makeGroupMsg(chatJid, '51988888888@s.whatsapp.net', 'm1', '!ping'));
    expect(sent).toEqual([]);

    // Non-whitelisted user IS still moderated
    await router.handleIncoming(makeGroupMsg(chatJid, '51988888888@s.whatsapp.net', 'm2', 'badword here'));
    expect(deleted).toEqual(['m2']);

    // Whitelisted user DOES get reply to !ping
    await router.handleIncoming(makeGroupMsg(chatJid, '51922222222@s.whatsapp.net', 'm3', '!ping'));
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain('pong');

    db.close();
  });
});
