import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SettingsStore } from '../features/settings.js';
import type { ModelProfilesStore } from '../features/model-profiles.js';
import type { ChatsStore } from '../features/chats.js';
import type { MemoryStore } from '../features/memory.js';
import type { ReminderStore } from '../features/reminders.js';
import type { ModerationStore } from '../features/moderation.js';
import type { ListsStore } from '../features/lists.js';
import type { ActivityStore } from '../features/activity.js';
import type { ConversationStore } from '../features/conversations.js';
import type { BotAgent } from '../llm/agent.js';
import type { WaClient } from '../wa/client.js';
import type { OpenRouterClient } from '../llm/openrouter.js';
import type { MessageRouter } from '../bot/router.js';
import { AuthService, LoginRateLimiter } from './auth.js';
import { createCsrfGuard, createRequireAuth, type AppEnv } from './middleware.js';
import { createAuthRoutes } from './routes/auth.js';
import { createWaRoutes } from './routes/wa.js';
import { createChatRoutes } from './routes/chats.js';
import { createMemoryRoutes } from './routes/memories.js';
import { createReminderRoutes } from './routes/reminders.js';
import { createModerationRoutes } from './routes/moderation.js';
import { createListRoutes } from './routes/lists.js';
import { createSettingsRoutes } from './routes/settings.js';
import { createActivityRoutes } from './routes/activity.js';
import { createDashboardChatRoutes } from './routes/chat.js';

export interface ServerDeps {
  config: AppConfig;
  logger: Logger;
  auth: AuthService;
  rateLimiter: LoginRateLimiter;
  wa: WaClient;
  settings: SettingsStore;
  modelProfiles?: ModelProfilesStore;
  chats: ChatsStore;
  memories: MemoryStore;
  reminders: ReminderStore;
  moderation: ModerationStore;
  lists?: ListsStore;
  activity: ActivityStore;
  conversations?: ConversationStore;
  agent?: BotAgent;
  openrouter: OpenRouterClient;
  router: MessageRouter;
  staticDir?: string;
}

export function createApp(deps: ServerDeps) {
  const app = new Hono<AppEnv>();
  const startedAtMs = Date.now();
  const requireAuth = createRequireAuth(deps.auth);

  // Basic security headers
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'same-origin');
  });

  // Unauthenticated minimal healthcheck for Dokploy
  app.get('/health', (c) => {
    const waStatus = deps.wa.getStatus();
    return c.json({
      status: 'ok',
      whatsapp: waStatus.state,
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
    });
  });

  // CSRF Origin check on mutating API calls
  app.use('/api/*', createCsrfGuard(deps.config.dashboardOrigin));

  // Auth routes
  app.route('/api/auth', createAuthRoutes(deps.auth, deps.rateLimiter, deps.config));

  // Protected API routes
  const api = new Hono<AppEnv>();
  api.use('*', requireAuth);

  api.get('/status', (c) => {
    return c.json({
      wa: deps.wa.getStatus(),
      stats: {
        enabledChats: deps.chats.countEnabled(),
        totalChats: deps.chats.count(),
        memories: deps.memories.count(),
        pendingReminders: deps.reminders.countPending(),
        pendingDeletions: deps.moderation.countPendingDeletions(),
        moderationHits24h: deps.moderation.countHitsSince(Date.now() - 24 * 60 * 60 * 1000),
      },
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
      timezone: deps.settings.get().timezone,
    });
  });

  api.route('/wa', createWaRoutes(deps.wa, deps.chats, deps.activity));
  api.route('/chats', createChatRoutes(deps.chats));
  api.route(
    '/memories',
    createMemoryRoutes(deps.memories, {
      openrouter: deps.openrouter,
      settings: deps.settings,
      modelProfiles: deps.modelProfiles,
      activity: deps.activity,
    }),
  );
  api.route('/reminders', createReminderRoutes(deps.reminders, deps.settings, deps.lists));
  api.route(
    '/moderation',
    createModerationRoutes(deps.moderation, deps.router, {
      settings: deps.settings,
      openrouter: deps.openrouter,
      modelProfiles: deps.modelProfiles,
    }),
  );
  if (deps.lists) {
    api.route('/lists', createListRoutes(deps.lists));
  }
  api.route('/', createSettingsRoutes(deps.settings, deps.openrouter, deps.modelProfiles));
  api.route(
    '/chat',
    createDashboardChatRoutes({
      agent: deps.agent,
      conversations: deps.conversations,
      settings: deps.settings,
      chats: deps.chats,
      activity: deps.activity,
      wa: deps.wa,
    }),
  );
  api.route('/activity', createActivityRoutes(deps.activity));

  app.route('/api', api);

  // Unknown API path -> JSON 404
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  // Serve built React SPA assets from dist/web
  const staticDir = deps.staticDir ?? path.resolve(process.cwd(), 'dist', 'web');
  const indexHtmlPath = path.join(staticDir, 'index.html');
  if (fs.existsSync(staticDir) && fs.existsSync(indexHtmlPath)) {
    const relativeRoot = path.relative(process.cwd(), staticDir) || '.';
    app.use('/*', serveStatic({ root: relativeRoot }));
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
    app.get('*', (c) => c.html(indexHtml));
  } else {
    app.get('/', (c) =>
      c.text('HomerBOT API is running. Dashboard UI build not found in dist/web.', 200),
    );
  }

  app.onError((err, c) => {
    deps.logger.error({ err, path: c.req.path }, 'Unhandled HTTP error');
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
