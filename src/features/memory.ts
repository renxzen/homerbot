import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { MemoryRecord } from '../types.js';

interface MemoryRow {
  id: number;
  scope: string;
  content: string;
  tags: string;
  created_by: string;
  created_at_ms: number;
  updated_at_ms: number;
}

function mapRow(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    scope: row.scope,
    content: row.content,
    tags: row.tags,
    createdBy: row.created_by,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export const memoryCreateSchema = z
  .object({
    scope: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(4000),
    tags: z.string().trim().max(500).optional().default(''),
    createdBy: z.string().trim().min(1).max(120).optional().default('admin'),
  })
  .strict();

export const memoryUpdateSchema = z
  .object({
    scope: z.string().trim().min(1).max(120).optional(),
    content: z.string().trim().min(1).max(4000).optional(),
    tags: z.string().trim().max(500).optional(),
  })
  .strict();

const MAX_FTS_TOKENS = 12;
const MAX_FTS_TOKEN_LENGTH = 64;

/**
 * Converts arbitrary user text into a safe SQLite FTS5 MATCH query.
 * Extracts alphanumeric/underscore tokens, quotes each token so FTS5 operators
 * and keywords (AND/OR/NOT/NEAR) are treated literally, and joins with OR.
 * Returns an empty string if no usable tokens remain.
 */
export function sanitizeFtsQuery(query: string): string {
  const rawTokens = query.match(/[\p{L}\p{N}_]+/gu);
  if (!rawTokens || rawTokens.length === 0) return '';

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const raw of rawTokens) {
    const trimmed = raw.slice(0, MAX_FTS_TOKEN_LENGTH);
    const key = trimmed.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    tokens.push(`"${trimmed}"*`);
    if (tokens.length >= MAX_FTS_TOKENS) break;
  }

  return tokens.join(' OR ');
}

export class MemoryStore {
  constructor(private readonly db: Db) {}

  create(input: z.input<typeof memoryCreateSchema>): MemoryRecord {
    const parsed = memoryCreateSchema.parse(input);
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT INTO memories (scope, content, tags, created_by, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(parsed.scope, parsed.content, parsed.tags, parsed.createdBy, now, now);

    return this.get(Number(info.lastInsertRowid))!;
  }

  get(id: number): MemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as
      | MemoryRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  update(id: number, patch: z.input<typeof memoryUpdateSchema>): MemoryRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    const validated = memoryUpdateSchema.parse(patch);

    const nextScope = validated.scope ?? existing.scope;
    const nextContent = validated.content ?? existing.content;
    const nextTags = validated.tags ?? existing.tags;
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE memories
         SET scope = ?, content = ?, tags = ?, updated_at_ms = ?
         WHERE id = ?`,
      )
      .run(nextScope, nextContent, nextTags, now, id);

    return this.get(id);
  }

  delete(id: number): boolean {
    const info = this.db.prepare('DELETE FROM memories WHERE id = ?').run(id);
    return info.changes > 0;
  }

  list(options?: {
    scope?: string;
    query?: string;
    includeGlobal?: boolean;
    limit?: number;
  }): MemoryRecord[] {
    const safeLimit = Math.max(1, Math.min(500, options?.limit ?? 100));
    const scope = options?.scope?.trim();
    const includeGlobal = options?.includeGlobal ?? false;
    const rawQuery = options?.query?.trim() ?? '';

    const scopeConditions: string[] = [];
    const scopeParams: unknown[] = [];

    if (scope) {
      if (includeGlobal && scope !== 'global') {
        scopeConditions.push("(m.scope = ? OR m.scope = 'global')");
        scopeParams.push(scope);
      } else {
        scopeConditions.push('m.scope = ?');
        scopeParams.push(scope);
      }
    }

    if (rawQuery) {
      const ftsQuery = sanitizeFtsQuery(rawQuery);
      if (ftsQuery) {
        try {
          const whereParts = ['memories_fts MATCH ?', ...scopeConditions];
          const sql = `
            SELECT m.*
            FROM memories_fts
            JOIN memories m ON m.id = memories_fts.rowid
            WHERE ${whereParts.join(' AND ')}
            ORDER BY bm25(memories_fts) ASC, m.updated_at_ms DESC, m.id DESC
            LIMIT ?
          `;
          const rows = this.db.prepare(sql).all(ftsQuery, ...scopeParams, safeLimit) as MemoryRow[];
          return rows.map(mapRow);
        } catch {
          // Fall through to escaped LIKE search if FTS query fails for any reason.
        }
      }

      const likePattern = `%${escapeLikePattern(rawQuery)}%`;
      const whereParts = [
        "(m.content LIKE ? ESCAPE '\\' OR m.tags LIKE ? ESCAPE '\\')",
        ...scopeConditions,
      ];
      const sql = `
        SELECT m.*
        FROM memories m
        WHERE ${whereParts.join(' AND ')}
        ORDER BY m.updated_at_ms DESC, m.id DESC
        LIMIT ?
      `;
      const rows = this.db
        .prepare(sql)
        .all(likePattern, likePattern, ...scopeParams, safeLimit) as MemoryRow[];
      return rows.map(mapRow);
    }

    const whereClause = scopeConditions.length > 0 ? `WHERE ${scopeConditions.join(' AND ')}` : '';
    const sql = `
      SELECT m.*
      FROM memories m
      ${whereClause}
      ORDER BY m.updated_at_ms DESC, m.id DESC
      LIMIT ?
    `;
    const rows = this.db.prepare(sql).all(...scopeParams, safeLimit) as MemoryRow[];
    return rows.map(mapRow);
  }

  retrieveRelevant(
    chatJid: string,
    query: string,
    options?: { includeGlobal?: boolean; limit?: number },
  ): MemoryRecord[] {
    const includeGlobal = options?.includeGlobal ?? true;
    const limit = Math.max(1, Math.min(50, options?.limit ?? 8));
    return this.list({
      scope: chatJid,
      query,
      includeGlobal,
      limit,
    });
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM memories').get() as {
      count: number;
    };
    return row.count;
  }

  listScopes(): Array<{ scope: string; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT scope, COUNT(*) AS count
         FROM memories
         GROUP BY scope
         ORDER BY CASE WHEN scope = 'global' THEN 0 ELSE 1 END, count DESC, scope ASC`,
      )
      .all() as Array<{ scope: string; count: number }>;
    return rows.map((r) => ({ scope: r.scope, count: Number(r.count) }));
  }

  runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }
}
