import type { Db } from '../db/index.js';
import type { ActivityLevel, ActivityLogRecord } from '../types.js';

interface ActivityRow {
  id: number;
  level: ActivityLevel;
  category: string;
  chat_jid: string | null;
  summary: string;
  details_json: string | null;
  created_at_ms: number;
}

function mapRow(row: ActivityRow): ActivityLogRecord {
  let details: Record<string, unknown> | null = null;
  if (row.details_json) {
    try {
      details = JSON.parse(row.details_json) as Record<string, unknown>;
    } catch {
      details = null;
    }
  }
  return {
    id: row.id,
    level: row.level,
    category: row.category,
    chatJid: row.chat_jid,
    summary: row.summary,
    details,
    createdAtMs: row.created_at_ms,
  };
}

export class ActivityStore {
  constructor(private readonly db: Db) {}

  log(entry: {
    level: ActivityLevel;
    category: string;
    chatJid?: string | null;
    summary: string;
    details?: Record<string, unknown> | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO activity_logs (level, category, chat_jid, summary, details_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.level,
        entry.category,
        entry.chatJid ?? null,
        entry.summary.slice(0, 500),
        entry.details ? JSON.stringify(entry.details) : null,
        Date.now(),
      );
  }

  list(limit: number = 100, category?: string): ActivityLogRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const where = category ? 'WHERE category = ?' : '';
    const params = category ? [category, safeLimit] : [safeLimit];
    const rows = this.db
      .prepare(
        `SELECT * FROM activity_logs ${where} ORDER BY created_at_ms DESC, id DESC LIMIT ?`,
      )
      .all(...params) as ActivityRow[];
    return rows.map(mapRow);
  }

  prune(maxRows: number = 2000): void {
    this.db
      .prepare(
        `DELETE FROM activity_logs
         WHERE id NOT IN (SELECT id FROM activity_logs ORDER BY id DESC LIMIT ?)`,
      )
      .run(maxRows);
  }
}
