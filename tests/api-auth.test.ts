import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDatabase, type Db } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { AuthService, LoginRateLimiter } from '../src/server/auth.js';
import { SettingsStore } from '../src/features/settings.js';
import { ChatsStore } from '../src/features/chats.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import { ActivityStore } from '../src/features/activity.js';
import { createApp } from '../src/server/app.js';
import type { WaClient } from '../src/wa/client.js';
import type { OpenRouterClient } from '../src/llm/openrouter.js';
import type { MessageRouter } from '../src/bot/router.js';

const SECRET_KEY = 'sk-or-v1-super-secret-test-key-987654321';
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'correct-horse-battery';
const DASHBOARD_ORIGIN = 'http://localhost:3000';

function extractSessionCookie(setCookieHeader: string | null): string {
  expect(setCookieHeader).toBeTruthy();
  const match = setCookieHeader!.match(/homerbot_session=[^;]+/);
  expect(match).not.toBeNull();
  return match![0];
}

describe('API auth, CRUD, secrets protection, and CSRF', () => {
  let db: Db;
  let moderation: ModerationStore;
  let app: ReturnType<typeof createApp>;
  let resolvePendingSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: '/tmp/homerbot-test-data',
      TZ: 'America/Lima',
      DASHBOARD_USERNAME: ADMIN_USER,
      DASHBOARD_PASSWORD: ADMIN_PASS,
      DASHBOARD_SECURE_COOKIE: 'false',
      DASHBOARD_ORIGIN,
      OPENROUTER_API_KEY: SECRET_KEY,
    });
    const logger = createLogger('silent', false);
    const auth = new AuthService(db);
    await auth.ensureAdminUser(ADMIN_USER, ADMIN_PASS);
    const rateLimiter = new LoginRateLimiter(5, 15 * 60 * 1000);
    const settings = new SettingsStore(db, config);
    const chats = new ChatsStore(db);
    const memories = new MemoryStore(db);
    const reminders = new ReminderStore(db);
    moderation = new ModerationStore(db);
    const activity = new ActivityStore(db);

    const waStub = {
      getStatus: () => ({
        state: 'open',
        connectedPhone: '51999111222',
        connectedName: 'homerbot-test',
        connectedLid: null,
        lastDisconnectReason: null,
        hasQr: false,
        updatedAtMs: Date.now(),
      }),
      getQrDataUrl: async () => null,
      requestPairingCode: async () => '12345678',
      logout: async () => undefined,
      reconnect: async () => undefined,
    } as unknown as WaClient;

    const openrouterStub = {
      listModels: async () => [],
      testModel: async (model: string) => ({ ok: true, model, latencyMs: 10, reply: 'ok' }),
    } as unknown as OpenRouterClient;

    resolvePendingSpy = vi.fn(async (id: number, decision: 'approve' | 'reject', resolvedBy: string) =>
      moderation.resolvePendingDeletion(id, decision === 'approve' ? 'approved' : 'rejected', resolvedBy),
    );
    const routerStub = {
      resolvePending: resolvePendingSpy,
    } as unknown as MessageRouter;

    app = createApp({
      config,
      logger,
      auth,
      rateLimiter,
      wa: waStub,
      settings,
      chats,
      memories,
      reminders,
      moderation,
      activity,
      openrouter: openrouterStub,
      router: routerStub,
      staticDir: '/tmp/homerbot-nonexistent-static',
    });
  });

  afterEach(() => {
    db.close();
  });

  async function loginAsAdmin(ip = '10.0.0.10'): Promise<string> {
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
    });
    expect(res.status).toBe(200);
    return extractSessionCookie(res.headers.get('set-cookie'));
  }

  it('serves /health unauthenticated and blocks protected API endpoints with 401', async () => {
    const health = await app.request('/health');
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { status: string; whatsapp: string };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.whatsapp).toBe('open');

    for (const path of ['/api/settings', '/api/chats', '/api/memories', '/api/moderation/rules']) {
      const res = await app.request(path);
      expect(res.status, `Expected 401 for ${path}`).toBe(401);
    }
  });

  it('returns 401 on wrong password and 429 after 5 failed login attempts', async () => {
    const attackerIp = '203.0.113.5';
    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': attackerIp,
        },
        body: JSON.stringify({ username: ADMIN_USER, password: 'wrong-password' }),
      });
      expect(res.status).toBe(401);
    }

    const blocked = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': attackerIp,
      },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  it('authenticates and unlocks CRUD for chats, memories, reminders, moderation rules, and pending resolve', async () => {
    const cookie = await loginAsAdmin();
    const headers = {
      cookie,
      'content-type': 'application/json',
      origin: DASHBOARD_ORIGIN,
    };

    // Chats CRUD (including adminNumbers & moderationMode)
    const chatJid = '120363000000000099@g.us';
    const createChat = await app.request('/api/chats', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jid: chatJid, name: 'Family Group', respondMode: 'mention_only', moderateEnabled: true }),
    });
    expect(createChat.status).toBe(201);

    const patchChat = await app.request(`/api/chats/${encodeURIComponent(chatJid)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        adminNumbers: ['+51 922-222-222'],
        moderationMode: 'confirm',
        trustWaGroupAdmins: false,
      }),
    });
    expect(patchChat.status).toBe(200);
    const patchedChatJson = (await patchChat.json()) as {
      chat: { adminNumbers: string[]; moderationMode: string; trustWaGroupAdmins: boolean };
    };
    expect(patchedChatJson.chat.adminNumbers).toEqual(['51922222222']);
    expect(patchedChatJson.chat.moderationMode).toBe('confirm');
    expect(patchedChatJson.chat.trustWaGroupAdmins).toBe(false);

    const listChats = await app.request('/api/chats', { headers: { cookie } });
    expect(listChats.status).toBe(200);
    expect(((await listChats.json()) as { chats: unknown[] }).chats).toHaveLength(1);

    // Memories CRUD
    const createMem = await app.request('/api/memories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ scope: chatJid, content: 'Gate code is 4321', tags: 'home' }),
    });
    expect(createMem.status).toBe(201);
    const memId = ((await createMem.json()) as { memory: { id: number } }).memory.id;

    const patchMem = await app.request(`/api/memories/${memId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ content: 'Gate code is 9876' }),
    });
    expect(patchMem.status).toBe(200);
    expect(((await patchMem.json()) as { memory: { content: string } }).memory.content).toBe('Gate code is 9876');

    const deleteMem = await app.request(`/api/memories/${memId}`, { method: 'DELETE', headers });
    expect(deleteMem.status).toBe(200);

    // Reminders CRUD
    const createRem = await app.request('/api/reminders', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        chatJid,
        message: 'Water plants',
        dueAtMs: Date.now() + 3600_000,
        recurrence: 'daily',
      }),
    });
    expect(createRem.status).toBe(201);
    const remId = ((await createRem.json()) as { reminder: { id: number } }).reminder.id;

    const patchRem = await app.request(`/api/reminders/${remId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ message: 'Water balcony plants' }),
    });
    expect(patchRem.status).toBe(200);
    expect(((await patchRem.json()) as { reminder: { message: string } }).reminder.message).toBe(
      'Water balcony plants',
    );

    const deleteRem = await app.request(`/api/reminders/${remId}`, { method: 'DELETE', headers });
    expect(deleteRem.status).toBe(200);

    // Moderation rules CRUD
    const createRule = await app.request('/api/moderation/rules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ chatJid, pattern: 'scam', mode: 'confirm' }),
    });
    expect(createRule.status).toBe(201);
    const ruleId = ((await createRule.json()) as { rule: { id: number } }).rule.id;

    const listRules = await app.request(`/api/moderation/rules?chatJid=${encodeURIComponent(chatJid)}`, {
      headers: { cookie },
    });
    expect(listRules.status).toBe(200);
    expect(((await listRules.json()) as { rules: Array<{ id: number }> }).rules.some((r) => r.id === ruleId)).toBe(true);

    const deleteRule = await app.request(`/api/moderation/rules/${ruleId}`, { method: 'DELETE', headers });
    expect(deleteRule.status).toBe(200);

    // Pending confirmation resolve endpoint
    const pending = moderation.createPendingDeletion({
      chatJid,
      matchedPattern: 'scam',
      targetMessageId: 'TGT_API_1',
      targetSenderJid: '51944444444@s.whatsapp.net',
      targetSnippet: 'free scam coin',
      expiresAtMs: Date.now() + 60_000,
    });

    const resolveRes = await app.request(`/api/moderation/pending/${pending.id}/resolve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(resolveRes.status).toBe(200);
    const resolvedJson = (await resolveRes.json()) as {
      pending: { status: string; resolvedBy: string };
    };
    expect(resolvedJson.pending.status).toBe('approved');
    expect(resolvedJson.pending.resolvedBy).toBe(`dashboard:${ADMIN_USER}`);
    expect(resolvePendingSpy).toHaveBeenCalledWith(pending.id, 'approve', `dashboard:${ADMIN_USER}`);

    // Resolving again returns 404
    const resolveAgain = await app.request(`/api/moderation/pending/${pending.id}/resolve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ decision: 'reject' }),
    });
    expect(resolveAgain.status).toBe(404);
  });

  it('rejects secret/unknown keys on PUT /api/settings and never leaks openrouterApiKey on GET /api/settings', async () => {
    const cookie = await loginAsAdmin();

    const getRes = await app.request('/api/settings', { headers: { cookie } });
    expect(getRes.status).toBe(200);
    const rawText = await getRes.text();
    expect(rawText).not.toContain(SECRET_KEY);
    const parsed = JSON.parse(rawText) as { env: { openrouterApiKeyConfigured: boolean } };
    expect(parsed.env.openrouterApiKeyConfigured).toBe(true);

    const putSecret = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        cookie,
        'content-type': 'application/json',
        origin: DASHBOARD_ORIGIN,
      },
      body: JSON.stringify({ openrouter_api_key: 'sk-attacker-injected' }),
    });
    expect(putSecret.status).toBe(400);
  });

  it('rejects cross-origin POST and PUT requests with 403 via CSRF guard', async () => {
    const cookie = await loginAsAdmin();

    const crossOriginPost = await app.request('/api/memories', {
      method: 'POST',
      headers: {
        cookie,
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ scope: 'global', content: 'csrf attempt' }),
    });
    expect(crossOriginPost.status).toBe(403);

    const crossOriginPut = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        cookie,
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ bot_name: 'pwned' }),
    });
    expect(crossOriginPut.status).toBe(403);
  });
});
