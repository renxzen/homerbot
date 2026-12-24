import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { AppConfig } from '../config.js';
import { MODEL_PRESETS, type RuntimeSettings, type SettingsResponse } from '../types.js';
import { optionalEffortSchema, phoneNumberSchema, timezoneSchema } from './validation.js';

export const DEFAULT_SYSTEM_PROMPT = [
  'You are a helpful, concise WhatsApp assistant.',
  'Use short, WhatsApp-friendly formatting (*bold*, bullet lists, no markdown tables).',
  'When the user asks to remember something, recall saved facts, set/list/cancel reminders, or manage moderation rules, use the provided tools.',
  'Always interpret relative dates and times in the configured timezone shown in the system context.',
  'Respond in the same language the user writes in.',
].join('\n');

export const runtimeSettingsUpdateSchema = z
  .object({
    openrouter_model: z.string().trim().min(1).max(200).optional(),
    openrouter_vision_model: z.string().trim().min(1).max(200).optional(),
    openrouter_text_effort: optionalEffortSchema,
    openrouter_vision_effort: optionalEffortSchema,
    openrouter_max_tokens: z.number().int().min(64).max(16384).optional(),
    openrouter_temperature: z.number().min(0).max(2).nullable().optional(),
    system_prompt: z.string().max(8000).optional(),
    bot_name: z.string().trim().min(1).max(60).optional(),
    bot_prefix: z.string().trim().min(1).max(5).optional(),
    timezone: timezoneSchema.optional(),
    admin_numbers: z.array(phoneNumberSchema).max(100).optional(),
    allow_all_chats: z.boolean().optional(),
    allow_self_chat: z.boolean().optional(),
    default_delete_mode: z.enum(['silent', 'notify', 'confirm']).optional(),
    default_delete_warning: z.string().max(500).optional(),
    default_confirm_timeout_minutes: z.number().int().min(1).max(1440).optional(),
    moderation_eval_model: z.string().trim().min(1).max(200).nullable().optional(),
    moderation_eval_effort: optionalEffortSchema,
    moderation_eval_threshold: z.number().min(0.05).max(0.99).optional(),
    moderation_context_limit: z.number().int().min(0).max(50).optional(),
    memory_optimize_model: z.string().trim().min(1).max(200).nullable().optional(),
    memory_optimize_effort: optionalEffortSchema,
    allowed_reply_numbers: z.array(phoneNumberSchema).max(200).optional(),
    memory_writer_numbers: z.array(phoneNumberSchema).max(200).optional(),
    reply_prefix_enabled: z.boolean().optional(),
    reply_prefix_text: z.string().trim().max(40).optional(),
    ack_mode: z.enum(['none', 'reaction', 'placeholder_edit']).optional(),
    web_search_enabled: z.boolean().optional(),
    web_search_provider: z.enum(['openrouter', 'searxng']).optional(),
    web_search_engine: z.enum(['auto', 'parallel', 'exa', 'perplexity']).optional(),
    web_search_max_results: z.number().int().min(1).max(10).optional(),
    location_ttl_days: z.number().int().min(0).max(365).optional(),
  })
  .strict();

const SETTING_KEYS = Object.keys(
  runtimeSettingsUpdateSchema.shape,
) as (keyof RuntimeSettings)[];

export class SettingsStore {
  private cache: RuntimeSettings;

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {
    this.seedDefaults();
    this.cache = this.loadFromDb();
  }

  private getDefaults(): RuntimeSettings {
    return {
      openrouter_model: this.config.seed.openrouterModel,
      openrouter_vision_model: this.config.seed.openrouterVisionModel,
      openrouter_text_effort: 'low',
      openrouter_vision_effort: 'low',
      openrouter_max_tokens: this.config.seed.openrouterMaxTokens,
      openrouter_temperature: this.config.seed.openrouterTemperature,
      system_prompt: DEFAULT_SYSTEM_PROMPT,
      bot_name: this.config.seed.botName,
      bot_prefix: this.config.seed.botPrefix,
      timezone: this.config.tz,
      admin_numbers: this.config.seed.adminNumbers,
      allow_all_chats: this.config.seed.allowAllChats,
      allow_self_chat: this.config.seed.allowSelfChat,
      default_delete_mode: this.config.seed.defaultDeleteMode,
      default_delete_warning: this.config.seed.defaultDeleteWarning,
      default_confirm_timeout_minutes: this.config.seed.defaultConfirmTimeoutMinutes,
      moderation_eval_model: '~typesafe/jev-latest',
      moderation_eval_effort: 'low',
      moderation_eval_threshold: 0.5,
      moderation_context_limit: 10,
      memory_optimize_model: null,
      memory_optimize_effort: 'high',
      allowed_reply_numbers: [],
      memory_writer_numbers: [],
      reply_prefix_enabled: true,
      reply_prefix_text: 'HOMERBOT:',
      ack_mode: 'reaction',
      web_search_enabled: true,
      web_search_provider: 'openrouter',
      web_search_engine: 'parallel',
      web_search_max_results: 5,
      location_ttl_days: 5,
    };
  }

  private seedDefaults(): void {
    const defaults = this.getDefaults();
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
    );
    const now = Date.now();
    const tx = this.db.transaction(() => {
      for (const key of SETTING_KEYS) {
        insert.run(key, JSON.stringify(defaults[key]), now);
      }
    });
    tx();
  }

  private loadFromDb(): RuntimeSettings {
    const defaults = this.getDefaults();
    const rows = this.db.prepare('SELECT key, value_json FROM settings').all() as Array<{
      key: string;
      value_json: string;
    }>;
    const map = new Map(rows.map((r) => [r.key, r.value_json]));
    const result: Record<string, unknown> = { ...defaults };

    for (const key of SETTING_KEYS) {
      const raw = map.get(key);
      if (raw === undefined) continue;
      try {
        result[key] = JSON.parse(raw);
      } catch {
        result[key] = defaults[key];
      }
    }

    return result as unknown as RuntimeSettings;
  }

  get(): RuntimeSettings {
    return {
      ...this.cache,
      admin_numbers: [...this.cache.admin_numbers],
      allowed_reply_numbers: [...this.cache.allowed_reply_numbers],
      memory_writer_numbers: [...this.cache.memory_writer_numbers],
    };
  }

  update(patch: Partial<RuntimeSettings>): RuntimeSettings {
    const validated = runtimeSettingsUpdateSchema.parse(patch);
    const now = Date.now();
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value_json, updated_at_ms)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms
    `);
    const tx = this.db.transaction(() => {
      for (const [k, v] of Object.entries(validated)) {
        if (v !== undefined) {
          upsert.run(k, JSON.stringify(v), now);
        }
      }
    });
    tx();
    this.cache = this.loadFromDb();
    return this.get();
  }

  toResponse(): SettingsResponse {
    return {
      settings: this.get(),
      env: {
        openrouterApiKeyConfigured: Boolean(this.config.openrouterApiKey),
        openrouterBaseUrl: this.config.openrouterBaseUrl,
        searxngConfigured: Boolean(this.config.searxngBaseUrl),
        searxngBaseUrl: this.config.searxngBaseUrl || null,
        googleMapsApiKeyConfigured: Boolean(this.config.googleMapsApiKey),
        dashboardUsername: this.config.dashboardUsername,
        dashboardSecureCookie: this.config.dashboardSecureCookie,
        dataDir: this.config.dataDir,
        defaultTimezone: this.config.tz,
      },
      presets: [...MODEL_PRESETS],
    };
  }
}
