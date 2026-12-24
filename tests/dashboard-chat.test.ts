import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { SettingsStore } from '../src/features/settings.js';
import { ModelProfilesStore } from '../src/features/model-profiles.js';
import { ChatsStore } from '../src/features/chats.js';
import { ConversationStore } from '../src/features/conversations.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import { ActivityStore } from '../src/features/activity.js';
import { BotAgent } from '../src/llm/agent.js';
import type { OpenRouterClient } from '../src/llm/openrouter.js';
import { AuthService, LoginRateLimiter } from '../src/server/auth.js';
import { createApp } from '../src/server/app.js';

describe('Dashboard Chat API (/api/chat)', () => {
  async function setup(connectedJid: string | null = '51999111222@s.whatsapp.net') {
    const db = openDatabase(':memory:');
    const config = loadConfig({
      DATA_DIR: '/tmp/homerbot-dash-chat',
      DASHBOARD_USERNAME: 'admin',
      DASHBOARD_PASSWORD: 'strongpassword',
      DASHBOARD_SECURE_COOKIE: 'false',
      OPENROUTER_API_KEY: 'sk-test',
    });
    const logger = createLogger('silent');
    const auth = new AuthService(db);
    await auth.ensureAdminUser('admin', 'strongpassword');

    const settings = new SettingsStore(db, config);
    const modelProfiles = new ModelProfilesStore(db);
    const chats = new ChatsStore(db);
    const conversations = new ConversationStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const activity = new ActivityStore(db);

    let callIdx = 0;
    const openrouterStub = {
      isConfigured: () => true,
      chatCompletion: async () => {
        callIdx += 1;
        if (callIdx === 1) {
          return {
            content: '',
            toolCalls: [
              {
                id: 'tc-1',
                type: 'function',
                function: {
                  name: 'save_memory',
                  arguments: JSON.stringify({ content: 'Coffee beans on top shelf' }),
                },
              },
            ],
            finishReason: 'tool_calls',
            model: 'deepseek/deepseek-v4.1-flash-1214',
          };
        }
        return {
          content: 'Saved that to global memory!',
          toolCalls: [],
          finishReason: 'stop',
          model: 'deepseek/deepseek-v4.1-flash-1214',
        };
      },
    } as unknown as OpenRouterClient;

    const agent = new BotAgent(
      openrouterStub,
      conversations,
      { memories, reminders, moderation },
      logger,
      modelProfiles,
    );

    const app = createApp({
      config,
      logger,
      auth,
      rateLimiter: new LoginRateLimiter(),
      wa: {
        getStatus: () => ({ state: 'open' }),
        getBotIdentities: () => ({ jid: connectedJid, lid: null }),
      } as never,
      settings,
      modelProfiles,
      chats,
      memories,
      reminders,
      moderation,
      activity,
      conversations,
      agent,
      openrouter: openrouterStub,
      router: {} as never,
      staticDir: '/tmp/nonexistent-static',
    });

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'strongpassword' }),
    });
    const cookie = loginRes.headers.get('set-cookie')!.match(/homerbot_session=[^;]+/)![0];

    return { db, app, cookie, chats, conversations, memories, reminders };
  }

  it('requires authentication on GET/POST/DELETE /api/chat', async () => {
    const { db, app } = await setup();
    expect((await app.request('/api/chat')).status).toBe(401);
    expect(
      (
        await app.request('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'hi' }),
        })
      ).status,
    ).toBe(401);
    expect((await app.request('/api/chat', { method: 'DELETE' })).status).toBe(401);
    db.close();
  });

  it('runs tool calls, isolates history under dashboard:global, rejects invalid images, and clears cleanly', async () => {
    const { db, app, cookie, chats, conversations, memories } = await setup();
    const realChat = chats.create({
      jid: '555@g.us',
      name: 'Real Group',
      chatType: 'group',
    });
    conversations.append(realChat.jid, 'user', 'Friend', 'Real group message');

    // Invalid image data URL rejected
    const badImg = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        message: 'check this',
        imageDataUrl: 'data:text/plain;base64,aGVsbG8=',
      }),
    });
    expect(badImg.status).toBe(400);

    // Valid message runs save_memory tool in global scope
    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        message: 'remember coffee beans are on the top shelf',
        scope: 'global',
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      reply: string;
      historyKey: string;
      toolsUsed: Array<{ name: string; ok: boolean }>;
    };
    expect(json.reply).toBe('Saved that to global memory!');
    expect(json.historyKey).toBe('dashboard:global');
    expect(json.toolsUsed).toEqual([{ name: 'save_memory', ok: true }]);

    // Memory stored in global scope
    const saved = memories.list({ scope: 'global' });
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toBe('Coffee beans on top shelf');

    // Real WhatsApp group history untouched
    expect(conversations.getRecent(realChat.jid, 10)).toHaveLength(1);
    expect(conversations.getRecent('dashboard:global', 10)).toHaveLength(2);

    // History GET + DELETE
    const histRes = await app.request('/api/chat?scope=global', { headers: { Cookie: cookie } });
    expect(((await histRes.json()) as { messages: unknown[] }).messages).toHaveLength(2);

    const delRes = await app.request('/api/chat?scope=global', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(delRes.status).toBe(200);
    expect(conversations.getRecent('dashboard:global', 10)).toHaveLength(0);
    expect(conversations.getRecent(realChat.jid, 10)).toHaveLength(1);

    db.close();
  });

  it('uses targetChatJid when creating reminders from dashboard:global', async () => {
    const db = openDatabase(':memory:');
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    const moderation = new ModerationStore(db);
    const { executeTool } = await import('../src/llm/tools.js');

    const stores = { memories, reminders, moderation };
    // Missing target chat returns friendly error
    const noTarget = JSON.parse(
      await executeTool(
        'create_reminder',
        JSON.stringify({ message: 'Test', iso_datetime: '2026-12-20T09:00:00' }),
        {
          chatJid: 'global',
          targetReminderChatJid: null,
          senderJid: 'dashboard:admin',
          senderName: 'admin',
          timezone: 'America/Lima',
          isGlobalAdmin: true,
          canManageChatData: true,
          canModerateChat: true,
          useGlobalMemories: true,
        },
        stores,
      ),
    ) as { error?: string };
    expect(noTarget.error).toMatch(/No WhatsApp delivery chat/i);

    // With explicit targetChatJid, creates reminder targeting that WhatsApp JID
    const ok = JSON.parse(
      await executeTool(
        'create_reminder',
        JSON.stringify({ message: 'Test', iso_datetime: '2026-12-20T09:00:00' }),
        {
          chatJid: 'global',
          targetReminderChatJid: '777@g.us',
          senderJid: 'dashboard:admin',
          senderName: 'admin',
          timezone: 'America/Lima',
          isGlobalAdmin: true,
          canManageChatData: true,
          canModerateChat: true,
          useGlobalMemories: true,
        },
        stores,
      ),
    ) as { ok?: boolean; reminder?: { chatJid: string } };
    expect(ok.ok).toBe(true);
    expect(ok.reminder?.chatJid).toBe('777@g.us');
    db.close();
  });
});
