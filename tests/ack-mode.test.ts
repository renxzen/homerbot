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
import { MessageRouter } from '../src/bot/router.js';

function makeGroupMsg(chatJid: string, senderJid: string, id: string, text: string): WAMessage {
  return {
    key: { remoteJid: chatJid, id, fromMe: false, participant: senderJid },
    pushName: 'Tester',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: text },
  } as WAMessage;
}

describe('ack_mode setting & MessageRouter feedback', () => {
  function setup(agentImpl: () => Promise<string>) {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-ack-test' });
    const settings = new SettingsStore(db, cfg);
    const chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const activity = new ActivityStore(db);
    const chatJid = '400@g.us';
    chats.create({
      jid: chatJid,
      name: 'Ack Group',
      chatType: 'group',
      respondMode: 'always',
    });

    const events: string[] = [];
    let failEdit = false;

    const waStub = {
      getBotIdentities: () => ({ jid: '51999999999@s.whatsapp.net', lid: null }),
      wasSentByBot: () => false,
      getGroupInfo: async () => ({ name: 'Ack Group', botIsAdmin: true, adminJids: [], adminPhones: [] }),
      isWaGroupAdmin: async () => false,
      setTyping: async (_j: string, active: boolean) => {
        events.push(`typing:${active}`);
      },
      react: async (_j: string, key: { id?: string | null }, emoji: string) => {
        events.push(`react:${key.id}:${emoji}`);
      },
      sendText: async (_j: string, text: string) => {
        events.push(`send:${text}`);
        return { key: { remoteJid: _j, id: 'placeholder-1', fromMe: true } } as WAMessage;
      },
      editText: async (_j: string, key: { id?: string | null }, text: string) => {
        if (failEdit) throw new Error('edit window expired');
        events.push(`edit:${key.id}:${text}`);
        return undefined;
      },
      deleteMessage: async () => undefined,
    };

    const router = new MessageRouter({
      wa: waStub as never,
      settings,
      chats,
      memories,
      reminders,
      moderation,
      activity,
      agent: { run: agentImpl } as never,
      logger: createLogger('silent'),
    });

    return {
      db,
      settings,
      router,
      events,
      chatJid,
      setFailEdit: (v: boolean) => {
        failEdit = v;
      },
    };
  }

  it('defaults ack_mode to reaction and validates enum values', () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-ack-default' });
    const settings = new SettingsStore(db, cfg);
    expect(settings.get().ack_mode).toBe('reaction');
    expect(settings.update({ ack_mode: 'placeholder_edit' }).ack_mode).toBe('placeholder_edit');
    expect(settings.update({ ack_mode: 'none' }).ack_mode).toBe('none');
    expect(() => settings.update({ ack_mode: 'invalid' as never })).toThrow();
    db.close();
  });

  it('reaction mode reacts with hourglass, replies, then clears (or marks X on error)', async () => {
    const ok = setup(async () => 'All good!');
    await ok.router.handleIncoming(makeGroupMsg(ok.chatJid, '51911111111@s.whatsapp.net', 'm1', 'hi'));
    expect(ok.events).toEqual([
      'typing:true',
      'react:m1:⏳',
      'send:All good!',
      'react:m1:',
      'typing:false',
    ]);
    ok.db.close();

    const fail = setup(async () => {
      throw new Error('boom');
    });
    await fail.router.handleIncoming(makeGroupMsg(fail.chatJid, '51911111111@s.whatsapp.net', 'm2', 'hi'));
    expect(fail.events).toEqual([
      'typing:true',
      'react:m2:⏳',
      'send:Sorry, I hit an error: boom',
      'react:m2:❌',
      'typing:false',
    ]);
    fail.db.close();
  });

  it('placeholder_edit sends placeholder then edits, falling back to sendText if edit fails', async () => {
    const ok = setup(async () => 'Final answer');
    ok.settings.update({ ack_mode: 'placeholder_edit' });
    await ok.router.handleIncoming(makeGroupMsg(ok.chatJid, '51911111111@s.whatsapp.net', 'm1', 'hi'));
    expect(ok.events).toEqual([
      'typing:true',
      'send:⏳ Thinking...',
      'edit:placeholder-1:Final answer',
      'typing:false',
    ]);
    ok.db.close();

    const fb = setup(async () => 'Fallback answer');
    fb.settings.update({ ack_mode: 'placeholder_edit' });
    fb.setFailEdit(true);
    await fb.router.handleIncoming(makeGroupMsg(fb.chatJid, '51911111111@s.whatsapp.net', 'm2', 'hi'));
    expect(fb.events).toEqual([
      'typing:true',
      'send:⏳ Thinking...',
      'send:Fallback answer',
      'typing:false',
    ]);
    fb.db.close();
  });

  it('none mode uses only typing indicator and final reply', async () => {
    const ok = setup(async () => 'Quiet reply');
    ok.settings.update({ ack_mode: 'none' });
    await ok.router.handleIncoming(makeGroupMsg(ok.chatJid, '51911111111@s.whatsapp.net', 'm1', 'hi'));
    expect(ok.events).toEqual(['typing:true', 'send:Quiet reply', 'typing:false']);
    ok.db.close();
  });
});
