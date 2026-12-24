import { describe, expect, it, vi } from 'vitest';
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
import { MessageRouter } from '../src/bot/router.js';

function makeDmMsg(remoteJid: string, id: string, text: string, fromMe: boolean): WAMessage {
  return {
    key: {
      remoteJid,
      id,
      fromMe,
    },
    pushName: fromMe ? 'Owner' : 'Friend',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      conversation: text,
    },
  };
}

function makeHarness(allowSelfChat = true) {
  const db = openDatabase(':memory:');
  const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-dm-routing' });
  const settings = new SettingsStore(db, cfg);
  settings.update({ allow_self_chat: allowSelfChat, ack_mode: 'none' });
  const chats = new ChatsStore(db);
  const memories = new MemoryStore(db);
  const reminders = new ReminderStore(db);
  const moderation = new ModerationStore(db);
  const activity = new ActivityStore(db);

  const sent: Array<{ jid: string; text: string }> = [];
  const agentRun = vi.fn(async () => 'Mock LLM reply');
  const waStub = {
    getBotIdentities: () => ({ jid: '51900000000@s.whatsapp.net', lid: '10000000000001@lid' }),
    wasSentByBot: () => false,
    getGroupInfo: async () => null,
    isWaGroupAdmin: async () => false,
    sendText: async (jid: string, text: string) => {
      sent.push({ jid, text });
      return undefined;
    },
    editText: async () => undefined,
    react: async () => undefined,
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
    agent: { run: agentRun } as never,
    logger: createLogger('silent'),
  });

  return { db, settings, chats, sent, agentRun, router };
}

describe('DM routing & non-content filtering', () => {
  it('allows explicit !prefix fromMe commands and LLM prompts in other DMs when allow_self_chat is on', async () => {
    const h = makeHarness(true);
    const friendLid = '20000000000002@lid';
    h.chats.create({
      jid: friendLid,
      name: 'Alice Example',
      chatType: 'dm',
      respondMode: 'mention_only',
    });

    // Unprefixed outgoing DM should be ignored (no LLM reply, no message count bump)
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm1', 'hey normal text', true));
    expect(h.sent).toEqual([]);
    expect(h.agentRun).not.toHaveBeenCalled();
    expect(h.chats.get(friendLid)?.messageCount).toBe(0);

    // Explicit !prefix command works
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm2', '!ping', true));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].jid).toBe(friendLid);
    expect(h.sent[0].text).toContain('pong');

    // Explicit !prefix LLM prompt works
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm3', '!quien eres', true));
    expect(h.agentRun).toHaveBeenCalledTimes(1);
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]).toEqual({ jid: friendLid, text: 'Mock LLM reply' });

    h.db.close();
  });

  it('allows !prefix messages regardless of allow_self_chat, while gating unprefixed self-chat on allow_self_chat', async () => {
    const h = makeHarness(false);
    const selfLid = '10000000000001@lid';
    const friendLid = '20000000000002@lid';
    h.chats.create({ jid: selfLid, name: 'Self', chatType: 'dm', respondMode: 'mention_only' });
    h.chats.create({ jid: friendLid, name: 'Alice Example', chatType: 'dm', respondMode: 'mention_only' });

    // Unprefixed self-chat ignored when allow_self_chat is off
    await h.router.handleIncoming(makeDmMsg(selfLid, 's1', 'hello bot', true));
    expect(h.agentRun).not.toHaveBeenCalled();

    // Explicit !prefix commands/prompts still work everywhere
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm1', '!ping', true));
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm2', '!quien eres', true));
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0].text).toContain('pong');
    expect(h.agentRun).toHaveBeenCalledTimes(1);

    // Replayed bot-prefixed fromMe message is ignored (restart loop prevention)
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm3', 'HOMERBOT: !ping', true));
    expect(h.sent).toHaveLength(2);
    expect(h.agentRun).toHaveBeenCalledTimes(1);

    h.db.close();
  });

  it('allows unprefixed self-chat messages matching bot LID when allow_self_chat is on and chat is enabled', async () => {
    const h = makeHarness(true);
    const selfLid = '10000000000001@lid';
    h.chats.create({
      jid: selfLid,
      name: 'Self',
      chatType: 'dm',
      respondMode: 'mention_only',
    });

    await h.router.handleIncoming(makeDmMsg(selfLid, 'm1', 'hello bot', true));
    expect(h.agentRun).toHaveBeenCalledTimes(1);
    expect(h.sent).toEqual([{ jid: selfLid, text: 'Mock LLM reply' }]);

    h.db.close();
  });

  it('respects mention_only in other people DMs (no auto-reply to unprefixed incoming messages)', async () => {
    const h = makeHarness(true);
    const friendLid = '30000000000003@lid';
    h.chats.create({
      jid: friendLid,
      name: 'Bob Example',
      chatType: 'dm',
      respondMode: 'mention_only',
    });

    // Unprefixed incoming DM should NOT trigger LLM in mention_only mode
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm1', 'Uy', false));
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm2', 'Cómo vas?', false));
    expect(h.agentRun).not.toHaveBeenCalled();
    expect(h.sent).toEqual([]);

    // Prefixed incoming DM DOES trigger LLM
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm3', '!hola', false));
    expect(h.agentRun).toHaveBeenCalledTimes(1);
    expect(h.sent).toEqual([{ jid: friendLid, text: 'Mock LLM reply' }]);

    // In 'always' mode, unprefixed incoming DM DOES trigger LLM
    h.chats.update(friendLid, { respondMode: 'always' });
    await h.router.handleIncoming(makeDmMsg(friendLid, 'm4', 'Ahora sí?', false));
    expect(h.agentRun).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(2);

    h.db.close();
  });

  it('ignores non-content protocolMessage/reactionMessage sync events without polluting chats', async () => {
    const h = makeHarness(true);
    const protocolMsg: WAMessage = {
      key: { remoteJid: '10000000000001@lid', id: 'p1', fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { protocolMessage: { type: 5 } },
    };
    const reactionMsg: WAMessage = {
      key: { remoteJid: '40000000000004@lid', id: 'r1', fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { reactionMessage: { text: '👍' } },
    };

    await h.router.handleIncoming(protocolMsg);
    await h.router.handleIncoming(reactionMsg);

    expect(h.chats.list()).toEqual([]);
    expect(h.sent).toEqual([]);
    h.db.close();
  });

  it('allows owner fromMe replies to HomerBOT messages in a group while ignoring replies to own manual messages', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-group-reply' });
    const settings = new SettingsStore(db, cfg);
    settings.update({
      allow_self_chat: true,
      ack_mode: 'none',
      reply_prefix_enabled: true,
      reply_prefix_text: 'HOMERBOT:',
    });
    const chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const activity = new ActivityStore(db);

    const groupJid = '120363000000000001@g.us';
    chats.create({
      jid: groupJid,
      name: 'Solo Group',
      chatType: 'group',
      respondMode: 'mention_only',
    });

    const botIds = new Set(['bot-msg-1']);
    const sent: Array<{ jid: string; text: string }> = [];
    const agentRun = vi.fn(async () => 'Follow-up reply');
    const waStub = {
      getBotIdentities: () => ({ jid: '51900000000@s.whatsapp.net', lid: '10000000000001@lid' }),
      wasSentByBot: (id: string | null | undefined) => Boolean(id && botIds.has(id)),
      getGroupInfo: async () => ({ name: 'Solo Group', botIsAdmin: true, adminJids: [], adminPhones: [] }),
      isWaGroupAdmin: async () => true,
      sendText: async (jid: string, text: string) => {
        sent.push({ jid, text });
        return undefined;
      },
      editText: async () => undefined,
      react: async () => undefined,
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
      agent: { run: agentRun } as never,
      logger: createLogger('silent'),
    });

    const makeQuotedGroupMsg = (
      id: string,
      text: string,
      stanzaId: string,
      quotedText: string,
    ): WAMessage => ({
      key: { remoteJid: groupJid, id, fromMe: true },
      pushName: 'Owner',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        extendedTextMessage: {
          text,
          contextInfo: {
            stanzaId,
            participant: '51900000000@s.whatsapp.net',
            quotedMessage: { conversation: quotedText },
          },
        },
      },
    });

    // 1. Reply to owner's own normal message -> ignored
    await router.handleIncoming(makeQuotedGroupMsg('q1', 'note to self', 'manual-1', 'my own note'));
    expect(agentRun).not.toHaveBeenCalled();

    // 2. Reply to tracked bot message ID -> answered
    await router.handleIncoming(makeQuotedGroupMsg('q2', 'tell me more', 'bot-msg-1', 'previous answer'));
    expect(agentRun).toHaveBeenCalledTimes(1);

    // 3. Reply to pre-restart bot message (ID not in botSentIds, but starts with reply prefix) -> answered
    await router.handleIncoming(
      makeQuotedGroupMsg('q3', 'and what else?', 'old-bot-msg', 'HOMERBOT: earlier reply'),
    );
    expect(agentRun).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(2);

    db.close();
  });
});
