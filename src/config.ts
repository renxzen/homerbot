import 'dotenv/config';
import { z } from 'zod';
import path from 'node:path';

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === '') return defaultValue;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return defaultValue;
}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.replace(/[^\d]/g, ''))
    .filter(Boolean);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  DATA_DIR: z.string().min(1).default('/data'),
  TZ: z.string().min(1).default('America/Lima'),

  // Auth (strictly env-only)
  DASHBOARD_USERNAME: z.string().min(1).default('admin'),
  DASHBOARD_PASSWORD: z.string().optional().default(''),
  DASHBOARD_SECURE_COOKIE: z.string().optional(),
  DASHBOARD_ORIGIN: z.string().optional().default(''),

  // WhatsApp
  PAIRING_PHONE_NUMBER: z.string().optional().default(''),

  // OpenRouter (strictly env-only secrets)
  OPENROUTER_API_KEY: z.string().optional().default(''),
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  OPENROUTER_APP_URL: z.string().default('https://homerbot.local'),
  OPENROUTER_APP_NAME: z.string().default('HomerBOT'),

  // Optional self-hosted SearXNG (strictly env-only)
  SEARXNG_BASE_URL: z.string().optional().default(''),
  SEARXNG_API_KEY: z.string().optional().default(''),

  // Optional Google Places API (New) for Maps/nearby searches (strictly env-only)
  GOOGLE_MAPS_API_KEY: z.string().optional().default(''),

  // First-boot seed defaults
  BOT_NAME: z.string().min(1).default('HomerBOT'),
  BOT_PREFIX: z.string().min(1).max(5).default('!'),
  ADMIN_NUMBERS: z.string().optional().default(''),
  ALLOW_ALL_CHATS: z.string().optional(),
  ALLOW_SELF_CHAT: z.string().optional(),
  OPENROUTER_MODEL: z.string().min(1).default('deepseek/deepseek-v4.1-flash-1214'),
  OPENROUTER_VISION_MODEL: z.string().min(1).default('deepseek/deepseek-v4.1-flash-1214'),
  OPENROUTER_MAX_TOKENS: z.coerce.number().int().min(64).max(16384).default(1024),
  OPENROUTER_TEMPERATURE: z.string().optional().default(''),
  DEFAULT_DELETE_MODE: z.enum(['silent', 'notify', 'confirm']).default('silent'),
  DEFAULT_DELETE_WARNING: z.string().default('Message removed by moderation rules.'),
  DEFAULT_CONFIRM_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
});

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  logLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  dataDir: string;
  dbPath: string;
  authDir: string;
  tz: string;
  dashboardUsername: string;
  dashboardPassword: string;
  dashboardSecureCookie: boolean;
  dashboardOrigin: string;
  pairingPhoneNumber: string;
  openrouterApiKey: string;
  openrouterBaseUrl: string;
  openrouterAppUrl: string;
  openrouterAppName: string;
  searxngBaseUrl: string;
  searxngApiKey: string;
  googleMapsApiKey: string;
  seed: {
    botName: string;
    botPrefix: string;
    adminNumbers: string[];
    allowAllChats: boolean;
    allowSelfChat: boolean;
    openrouterModel: string;
    openrouterVisionModel: string;
    openrouterMaxTokens: number;
    openrouterTemperature: number | null;
    defaultDeleteMode: 'silent' | 'notify' | 'confirm';
    defaultDeleteWarning: string;
    defaultConfirmTimeoutMinutes: number;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  const dataDir = path.resolve(parsed.DATA_DIR);
  const defaultSecure = parsed.NODE_ENV === 'production';

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    dataDir,
    dbPath: path.join(dataDir, 'bot.db'),
    authDir: path.join(dataDir, 'auth'),
    tz: parsed.TZ,
    dashboardUsername: parsed.DASHBOARD_USERNAME,
    dashboardPassword: parsed.DASHBOARD_PASSWORD,
    dashboardSecureCookie: parseBool(parsed.DASHBOARD_SECURE_COOKIE, defaultSecure),
    dashboardOrigin: parsed.DASHBOARD_ORIGIN.trim().replace(/\/+$/, ''),
    pairingPhoneNumber: parsed.PAIRING_PHONE_NUMBER.replace(/[^\d]/g, ''),
    openrouterApiKey: parsed.OPENROUTER_API_KEY.trim(),
    openrouterBaseUrl: parsed.OPENROUTER_BASE_URL.replace(/\/+$/, ''),
    openrouterAppUrl: parsed.OPENROUTER_APP_URL,
    openrouterAppName: parsed.OPENROUTER_APP_NAME,
    searxngBaseUrl: parsed.SEARXNG_BASE_URL.trim().replace(/\/+$/, ''),
    searxngApiKey: parsed.SEARXNG_API_KEY.trim(),
    googleMapsApiKey: parsed.GOOGLE_MAPS_API_KEY.trim(),
    seed: {
      botName: parsed.BOT_NAME,
      botPrefix: parsed.BOT_PREFIX,
      adminNumbers: parseList(parsed.ADMIN_NUMBERS),
      allowAllChats: parseBool(parsed.ALLOW_ALL_CHATS, false),
      allowSelfChat: parseBool(parsed.ALLOW_SELF_CHAT, true),
      openrouterModel: parsed.OPENROUTER_MODEL,
      openrouterVisionModel: parsed.OPENROUTER_VISION_MODEL,
      openrouterMaxTokens: parsed.OPENROUTER_MAX_TOKENS,
      openrouterTemperature:
        parsed.OPENROUTER_TEMPERATURE.trim() !== '' &&
        Number.isFinite(Number(parsed.OPENROUTER_TEMPERATURE))
          ? Math.max(0, Math.min(2, Number(parsed.OPENROUTER_TEMPERATURE)))
          : null,
      defaultDeleteMode: parsed.DEFAULT_DELETE_MODE,
      defaultDeleteWarning: parsed.DEFAULT_DELETE_WARNING,
      defaultConfirmTimeoutMinutes: parsed.DEFAULT_CONFIRM_TIMEOUT_MINUTES,
    },
  };
}
