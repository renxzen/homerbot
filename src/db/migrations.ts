import type { Db } from './index.js';

interface Migration {
  version: number;
  name: string;
  up: (db: Db) => void;
}

const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          expires_at_ms INTEGER NOT NULL,
          created_at_ms INTEGER NOT NULL,
          user_agent TEXT,
          FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_expires ON admin_sessions(expires_at_ms);

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chats (
          jid TEXT PRIMARY KEY,
          name TEXT NOT NULL DEFAULT '',
          chat_type TEXT NOT NULL CHECK (chat_type IN ('dm', 'group')),
          respond_mode TEXT NOT NULL DEFAULT 'disabled' CHECK (respond_mode IN ('disabled', 'commands_only', 'mention_only', 'always')),
          moderate_enabled INTEGER NOT NULL DEFAULT 0,
          moderation_mode TEXT CHECK (moderation_mode IS NULL OR moderation_mode IN ('silent', 'notify', 'confirm')),
          delete_warning_text TEXT,
          confirm_timeout_minutes INTEGER,
          admin_numbers_json TEXT NOT NULL DEFAULT '[]',
          trust_wa_group_admins INTEGER NOT NULL DEFAULT 1,
          system_prompt_override TEXT,
          use_global_memories INTEGER NOT NULL DEFAULT 1,
          bot_is_admin INTEGER NOT NULL DEFAULT 0,
          message_count INTEGER NOT NULL DEFAULT 0,
          last_message_at_ms INTEGER,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS conversations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat_jid TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
          sender_name TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_conversations_chat_id ON conversations(chat_jid, id DESC);

        CREATE TABLE IF NOT EXISTS wa_messages (
          chat_jid TEXT NOT NULL,
          message_id TEXT NOT NULL,
          from_me INTEGER NOT NULL DEFAULT 0,
          raw_json TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          PRIMARY KEY (chat_jid, message_id)
        );
        CREATE INDEX IF NOT EXISTS idx_wa_messages_created ON wa_messages(created_at_ms);

        CREATE TABLE IF NOT EXISTS memories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          scope TEXT NOT NULL,
          content TEXT NOT NULL,
          tags TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope);

        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
          content,
          tags,
          content='memories',
          content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
          INSERT INTO memories_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, tags) VALUES('delete', old.id, old.content, old.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, tags) VALUES('delete', old.id, old.content, old.tags);
          INSERT INTO memories_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
        END;

        CREATE TABLE IF NOT EXISTS reminders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat_jid TEXT NOT NULL,
          creator_jid TEXT NOT NULL,
          message TEXT NOT NULL,
          due_at_ms INTEGER NOT NULL,
          timezone TEXT NOT NULL,
          recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled')),
          last_error TEXT,
          created_at_ms INTEGER NOT NULL,
          sent_at_ms INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(status, due_at_ms);

        CREATE TABLE IF NOT EXISTS moderation_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat_jid TEXT,
          pattern TEXT NOT NULL,
          is_regex INTEGER NOT NULL DEFAULT 0,
          mode TEXT NOT NULL DEFAULT 'inherit' CHECK (mode IN ('log', 'inherit', 'silent', 'notify', 'confirm')),
          notify_text TEXT,
          skip_admins INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_by TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mod_rules_chat ON moderation_rules(chat_jid, enabled);

        CREATE TABLE IF NOT EXISTS pending_deletions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          chat_jid TEXT NOT NULL,
          rule_id INTEGER,
          matched_pattern TEXT NOT NULL,
          target_message_id TEXT NOT NULL,
          target_sender_jid TEXT NOT NULL,
          target_participant TEXT,
          target_from_me INTEGER NOT NULL DEFAULT 0,
          target_snippet TEXT NOT NULL DEFAULT '',
          prompt_message_id TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'failed')),
          resolved_by TEXT,
          error TEXT,
          expires_at_ms INTEGER NOT NULL,
          created_at_ms INTEGER NOT NULL,
          resolved_at_ms INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_pending_del_status ON pending_deletions(status, expires_at_ms);
        CREATE INDEX IF NOT EXISTS idx_pending_del_prompt ON pending_deletions(chat_jid, prompt_message_id);

        CREATE TABLE IF NOT EXISTS moderation_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rule_id INTEGER,
          chat_jid TEXT NOT NULL,
          sender_jid TEXT NOT NULL,
          sender_name TEXT NOT NULL DEFAULT '',
          message_id TEXT NOT NULL,
          matched_pattern TEXT NOT NULL,
          action TEXT NOT NULL,
          resolved_by TEXT,
          snippet TEXT NOT NULL DEFAULT '',
          error TEXT,
          created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mod_logs_created ON moderation_logs(created_at_ms DESC);

        CREATE TABLE IF NOT EXISTS activity_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
          category TEXT NOT NULL,
          chat_jid TEXT,
          summary TEXT NOT NULL,
          details_json TEXT,
          created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at_ms DESC);
      `);
    },
  },
  {
    version: 2,
    name: 'model_profiles_and_reasoning_effort',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS model_profiles (
          model_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          supports_vision INTEGER NOT NULL DEFAULT 0,
          supports_tools INTEGER NOT NULL DEFAULT 1,
          reasoning_supported INTEGER NOT NULL DEFAULT 0,
          reasoning_toggle INTEGER NOT NULL DEFAULT 0,
          allowed_efforts_json TEXT NOT NULL DEFAULT '[]',
          default_effort TEXT,
          body_overrides_json TEXT NOT NULL DEFAULT '{}',
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );
      `);

      const now = Date.now();
      const seedProfiles = [
        {
          model_id: 'deepseek/deepseek-v4.1-flash-1214',
          name: 'DeepSeek: DeepSeek V4.1 Flash 1214',
          supports_vision: 1,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 1,
          allowed_efforts_json: JSON.stringify(['low', 'high', 'max']),
          default_effort: 'low',
          body_overrides_json: JSON.stringify({
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
        {
          model_id: 'z-ai/glm-5.4',
          name: 'Z.ai: GLM 5.4',
          supports_vision: 1,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 0,
          allowed_efforts_json: JSON.stringify(['low', 'high', 'max']),
          default_effort: 'low',
          body_overrides_json: JSON.stringify({
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
        {
          model_id: 'qwen/qwen4-max',
          name: 'Qwen: Qwen4 Max',
          supports_vision: 1,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 1,
          allowed_efforts_json: JSON.stringify(['low', 'high', 'xhigh']),
          default_effort: 'low',
          body_overrides_json: JSON.stringify({
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
        {
          model_id: 'google/gemini-helium',
          name: 'Google: Gemini Helium',
          supports_vision: 1,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 0,
          allowed_efforts_json: JSON.stringify(['minimal', 'low', 'medium', 'high', 'xhigh']),
          default_effort: 'low',
          body_overrides_json: JSON.stringify({
            service_tier: 'flex',
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
        {
          model_id: 'google/gemini-4-neon',
          name: 'Google: Gemini 4 Neon',
          supports_vision: 1,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 0,
          allowed_efforts_json: JSON.stringify(['low', 'medium', 'high', 'xhigh']),
          default_effort: 'low',
          body_overrides_json: JSON.stringify({
            service_tier: 'flex',
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
        {
          model_id: 'amazon/ergo-1.0',
          name: 'Amazon: Ergo',
          supports_vision: 0,
          supports_tools: 1,
          reasoning_supported: 1,
          reasoning_toggle: 0,
          allowed_efforts_json: JSON.stringify([]),
          default_effort: null,
          body_overrides_json: JSON.stringify({
            provider: { sort: 'price', allow_fallbacks: true },
          }),
        },
      ];

      const insertProfile = db.prepare(`
        INSERT OR IGNORE INTO model_profiles (
          model_id, name, supports_vision, supports_tools,
          reasoning_supported, reasoning_toggle, allowed_efforts_json,
          default_effort, body_overrides_json, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const p of seedProfiles) {
        insertProfile.run(
          p.model_id,
          p.name,
          p.supports_vision,
          p.supports_tools,
          p.reasoning_supported,
          p.reasoning_toggle,
          p.allowed_efforts_json,
          p.default_effort,
          p.body_overrides_json,
          now,
          now,
        );
      }

      // Seed effort settings and clear hardcoded temperature default so reasoning models use provider default
      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      );
      insertSetting.run('openrouter_text_effort', JSON.stringify('low'), now);
      insertSetting.run('openrouter_vision_effort', JSON.stringify('low'), now);
      db.prepare(
        `UPDATE settings SET value_json = 'null', updated_at_ms = ? WHERE key = 'openrouter_temperature' AND value_json = '0.4'`,
      ).run(now);
    },
  },
  {
    version: 3,
    name: 'moderation_system1_eval',
    up(db) {
      db.exec(`
        ALTER TABLE moderation_rules
          ADD COLUMN match_type TEXT NOT NULL DEFAULT 'contains'
          CHECK (match_type IN ('contains', 'regex', 'system1'));
        ALTER TABLE moderation_rules
          ADD COLUMN eval_enabled INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE moderation_rules
          ADD COLUMN eval_prompt TEXT;
        UPDATE moderation_rules SET match_type = 'regex' WHERE is_regex = 1;
      `);

      const now = Date.now();
      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      );
      insertSetting.run('moderation_eval_model', 'null', now);
      insertSetting.run('moderation_eval_effort', JSON.stringify('low'), now);
    },
  },
  {
    version: 4,
    name: 'moderation_decisions_api_defaults',
    up(db) {
      const now = Date.now();
      // Switch default System 1 evaluator from null (chat fallback) to OpenRouter Decisions API (Jev Latest)
      db.prepare(
        `UPDATE settings SET value_json = ?, updated_at_ms = ? WHERE key = 'moderation_eval_model' AND value_json = 'null'`,
      ).run(JSON.stringify('~typesafe/jev-latest'), now);
      db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      ).run('moderation_eval_model', JSON.stringify('~typesafe/jev-latest'), now);
      db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      ).run('moderation_eval_threshold', JSON.stringify(0.5), now);
    },
  },
  {
    version: 5,
    name: 'whitelists_and_reply_prefix',
    up(db) {
      db.exec(`
        ALTER TABLE chats ADD COLUMN allowed_reply_numbers_json TEXT;
        ALTER TABLE chats ADD COLUMN memory_writer_numbers_json TEXT NOT NULL DEFAULT '[]';
      `);

      const now = Date.now();
      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      );
      insertSetting.run('allowed_reply_numbers', JSON.stringify([]), now);
      insertSetting.run('memory_writer_numbers', JSON.stringify([]), now);
      insertSetting.run('reply_prefix_enabled', JSON.stringify(true), now);
      insertSetting.run('reply_prefix_text', JSON.stringify('HOMERBOT:'), now);
    },
  },
  {
    version: 6,
    name: 'ack_mode_setting',
    up(db) {
      db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      ).run('ack_mode', JSON.stringify('reaction'), Date.now());
    },
  },
  {
    version: 7,
    name: 'web_search_settings',
    up(db) {
      const now = Date.now();
      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      );
      insertSetting.run('web_search_enabled', JSON.stringify(true), now);
      insertSetting.run('web_search_provider', JSON.stringify('openrouter'), now);
      insertSetting.run('web_search_engine', JSON.stringify('parallel'), now);
      insertSetting.run('web_search_max_results', JSON.stringify(5), now);
    },
  },
  {
    version: 8,
    name: 'reminder_check_context',
    up(db) {
      db.exec(`
        ALTER TABLE reminders
          ADD COLUMN check_context INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 9,
    name: 'memory_optimize_model_settings',
    up(db) {
      const now = Date.now();
      const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      );
      insertSetting.run('memory_optimize_model', 'null', now);
      insertSetting.run('memory_optimize_effort', JSON.stringify('high'), now);
    },
  },
  {
    version: 10,
    name: 'moderation_rule_chats',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS moderation_rule_chats (
          rule_id INTEGER NOT NULL,
          chat_jid TEXT NOT NULL,
          PRIMARY KEY (rule_id, chat_jid),
          FOREIGN KEY (rule_id) REFERENCES moderation_rules(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_mod_rule_chats_chat ON moderation_rule_chats(chat_jid);
        INSERT OR IGNORE INTO moderation_rule_chats (rule_id, chat_jid)
          SELECT id, chat_jid FROM moderation_rules WHERE chat_jid IS NOT NULL;
      `);
    },
  },
  {
    version: 11,
    name: 'moderation_rule_inspect_images',
    up(db) {
      db.exec(`
        ALTER TABLE moderation_rules
          ADD COLUMN inspect_images INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 12,
    name: 'moderation_context_limit_setting',
    up(db) {
      db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      ).run('moderation_context_limit', JSON.stringify(10), Date.now());
    },
  },
  {
    version: 13,
    name: 'member_locations_and_ttl_setting',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS member_locations (
          member_key TEXT PRIMARY KEY,
          lid_jid TEXT,
          display_name TEXT,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          label TEXT,
          updated_at_ms INTEGER NOT NULL,
          confirmed_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_member_locations_lid ON member_locations(lid_jid);
      `);
      db.prepare(
        'INSERT OR IGNORE INTO settings (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      ).run('location_ttl_days', JSON.stringify(5), Date.now());
    },
  },
  {
    version: 14,
    name: 'moderation_rule_is_global',
    up(db) {
      db.exec(`
        ALTER TABLE moderation_rules
          ADD COLUMN is_global INTEGER NOT NULL DEFAULT 0;
        UPDATE moderation_rules
          SET is_global = 1
          WHERE NOT EXISTS (
            SELECT 1 FROM moderation_rule_chats rc WHERE rc.rule_id = moderation_rules.id
          );
      `);
    },
  },
  {
    version: 15,
    name: 'lists_and_list_items',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS lists (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          scope TEXT NOT NULL,
          name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          UNIQUE(scope, normalized_name)
        );
        CREATE INDEX IF NOT EXISTS idx_lists_scope ON lists(scope);

        CREATE TABLE IF NOT EXISTS list_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          list_id INTEGER NOT NULL,
          text TEXT NOT NULL,
          done INTEGER NOT NULL DEFAULT 0,
          created_by TEXT NOT NULL,
          created_by_name TEXT NOT NULL DEFAULT '',
          created_at_ms INTEGER NOT NULL,
          completed_at_ms INTEGER,
          FOREIGN KEY (list_id) REFERENCES lists(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_list_items_list ON list_items(list_id, done, id);
      `);
    },
  },
  {
    version: 16,
    name: 'reminder_list_id',
    up(db) {
      db.exec(`
        ALTER TABLE reminders
          ADD COLUMN list_id INTEGER REFERENCES lists(id) ON DELETE SET NULL;
      `);
    },
  },
];

export function runMigrations(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_ms INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version,
    ),
  );

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      migration.up(db);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at_ms) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, Date.now());
    });
    tx();
  }
}
