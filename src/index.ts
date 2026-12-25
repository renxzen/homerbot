import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { openDatabase } from './db/index.js';
import { SettingsStore } from './features/settings.js';
import { ModelProfilesStore } from './features/model-profiles.js';
import { ActivityStore } from './features/activity.js';
import { ChatsStore } from './features/chats.js';
import { ConversationStore } from './features/conversations.js';
import { MemoryStore } from './features/memory.js';
import { ReminderStore } from './features/reminders.js';
import { ModerationStore } from './features/moderation.js';
import { ListsStore } from './features/lists.js';
import { createWebSearchService } from './features/web-search.js';
import { MemberLocationStore } from './features/locations.js';
import { createPlacesService } from './features/places.js';
import { BotScheduler } from './features/scheduler.js';
import { OpenRouterClient } from './llm/openrouter.js';
import { BotAgent } from './llm/agent.js';
import { formatBotReply, WaClient } from './wa/client.js';
import { MessageRouter } from './bot/router.js';
import { AuthService, LoginRateLimiter } from './server/auth.js';
import { createApp } from './server/app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.logLevel, config.nodeEnv === 'development');

  logger.info(
    {
      nodeEnv: config.nodeEnv,
      port: config.port,
      dataDir: config.dataDir,
      timezone: config.tz,
    },
    'Starting HomerBOT WhatsApp bot & control panel',
  );

  const db = openDatabase(config.dbPath);
  const settings = new SettingsStore(db, config);
  const modelProfiles = new ModelProfilesStore(db);
  const activity = new ActivityStore(db);
  const chats = new ChatsStore(db);
  const conversations = new ConversationStore(db);
  const memories = new MemoryStore(db);
  const reminders = new ReminderStore(db);
  const moderation = new ModerationStore(db);
  const lists = new ListsStore(db);
  const auth = new AuthService(db);
  const rateLimiter = new LoginRateLimiter();

  // Seed initial admin user (never overwrites existing user password)
  const adminInit = await auth.ensureAdminUser(config.dashboardUsername, config.dashboardPassword);
  if (adminInit.generatedPassword) {
    logger.warn(
      { username: adminInit.username, generatedPassword: adminInit.generatedPassword },
      'DASHBOARD_PASSWORD was empty — generated a one-time initial admin password. Change it immediately or set DASHBOARD_PASSWORD in .env.',
    );
  }

  if (!config.openrouterApiKey) {
    logger.warn('OPENROUTER_API_KEY is not set in .env — LLM and vision replies will be unavailable until configured.');
  }

  const openrouter = new OpenRouterClient({
    apiKey: config.openrouterApiKey,
    baseUrl: config.openrouterBaseUrl,
    appUrl: config.openrouterAppUrl,
    appName: config.openrouterAppName,
  });

  const wa = new WaClient(config.authDir, db, logger, activity, {
    initialPairingPhone: config.pairingPhoneNumber || undefined,
  });
  wa.setOutgoingFormatter((text) => formatBotReply(text, settings.get()));

  const webSearch = createWebSearchService({
    searxngBaseUrl: config.searxngBaseUrl,
    searxngApiKey: config.searxngApiKey,
  });

  const locations = new MemberLocationStore(db);
  const places = createPlacesService({
    apiKey: config.googleMapsApiKey,
  });

  const agent = new BotAgent(
    openrouter,
    conversations,
    { memories, reminders, moderation, lists, webSearch, locations, places },
    logger,
    modelProfiles,
  );

  const router = new MessageRouter({
    wa,
    settings,
    chats,
    memories,
    reminders,
    moderation,
    lists,
    activity,
    agent,
    openrouter,
    modelProfiles,
    logger,
  });

  wa.onMessage((msg) => router.handleIncoming(msg));

  const scheduler = new BotScheduler(reminders, moderation, activity, wa, logger, {
    openrouter,
    settings,
    modelProfiles,
    auth,
    lists,
  });

  const app = createApp({
    config,
    logger,
    auth,
    rateLimiter,
    wa,
    settings,
    modelProfiles,
    chats,
    memories,
    reminders,
    moderation,
    lists,
    activity,
    conversations,
    agent,
    openrouter,
    router,
  });

  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: '0.0.0.0',
    },
    (info) => {
      logger.info({ address: info.address, port: info.port }, 'Dashboard & API server listening');
    },
  );

  scheduler.start();
  void wa.start();

  // Graceful shutdown
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully...');
    scheduler.stop();
    await wa.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      db.close();
    } catch {
      // ignore
    }
    logger.info('Shutdown complete');
    process.exit(0);
  };

  // Prevent known fire-and-forget Baileys v6 retry/decrypt rejections (e.g. assertSessions 400 bad-request)
  // from crashing the entire Node process in a Dokploy restart loop.
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    const stack = err.stack ?? '';
    const isBaileysNoise =
      stack.includes('@whiskeysockets/baileys') ||
      stack.includes('libsignal') ||
      err.name === 'SessionError' ||
      err.name === 'MessageCounterError';
    if (isBaileysNoise) {
      logger.warn(
        { err: { name: err.name, message: err.message } },
        'Suppressed unhandled Baileys/libsignal rejection (retry/decrypt)',
      );
      return;
    }
    logger.error({ err }, 'Unhandled promise rejection');
  });

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
