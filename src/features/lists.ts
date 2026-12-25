import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { ListItemRecord, ListRecord, ListWithItems } from '../types.js';

interface ListRow {
  id: number;
  scope: string;
  name: string;
  normalized_name: string;
  description: string;
  created_by: string;
  created_at_ms: number;
  updated_at_ms: number;
  item_count?: number;
  done_count?: number;
}

interface ListItemRow {
  id: number;
  list_id: number;
  text: string;
  done: number;
  created_by: string;
  created_by_name: string;
  created_at_ms: number;
  completed_at_ms: number | null;
}

export function normalizeListName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function mapItemRow(row: ListItemRow): ListItemRecord {
  return {
    id: row.id,
    listId: row.list_id,
    text: row.text,
    done: Boolean(row.done),
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAtMs: row.created_at_ms,
    completedAtMs: row.completed_at_ms,
  };
}

function mapListRow(row: ListRow): ListRecord {
  const itemCount = Number(row.item_count ?? 0);
  const doneCount = Number(row.done_count ?? 0);
  return {
    id: row.id,
    scope: row.scope,
    name: row.name,
    description: row.description,
    createdBy: row.created_by,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
    itemCount,
    openCount: Math.max(0, itemCount - doneCount),
    doneCount,
  };
}

export const listCreateSchema = z
  .object({
    scope: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional().default(''),
    items: z.array(z.string().trim().min(1).max(500)).max(200).optional().default([]),
    createdBy: z.string().trim().min(1).max(120).optional().default('admin'),
    createdByName: z.string().trim().max(120).optional().default(''),
  })
  .strict();

export const listUpdateSchema = z
  .object({
    scope: z.string().trim().min(1).max(120).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .strict();

export const listItemAddSchema = z
  .object({
    text: z.string().trim().min(1).max(500).optional(),
    items: z.array(z.string().trim().min(1).max(500)).min(1).max(100).optional(),
    createdBy: z.string().trim().min(1).max(120).optional().default('admin'),
    createdByName: z.string().trim().max(120).optional().default(''),
  })
  .strict()
  .refine((d) => Boolean(d.text || (d.items && d.items.length > 0)), {
    message: 'Provide text or items to add',
  });

export const listItemUpdateSchema = z
  .object({
    text: z.string().trim().min(1).max(500).optional(),
    done: z.boolean().optional(),
  })
  .strict()
  .refine((d) => d.text !== undefined || d.done !== undefined, {
    message: 'Provide text or done to update',
  });

const LIST_WITH_COUNTS_SELECT = `
  SELECT
    l.*,
    COUNT(i.id) AS item_count,
    COALESCE(SUM(CASE WHEN i.done = 1 THEN 1 ELSE 0 END), 0) AS done_count
  FROM lists l
  LEFT JOIN list_items i ON i.list_id = l.id
`;

export class ListsStore {
  constructor(private readonly db: Db) {}

  createList(input: z.input<typeof listCreateSchema>): ListWithItems {
    const parsed = listCreateSchema.parse(input);
    const normalized = normalizeListName(parsed.name);
    if (!normalized) {
      throw new Error('List name is required');
    }
    const existing = this.db
      .prepare('SELECT id FROM lists WHERE scope = ? AND normalized_name = ?')
      .get(parsed.scope, normalized) as { id: number } | undefined;
    if (existing) {
      throw new Error(`A list named "${parsed.name}" already exists in this scope.`);
    }

    const now = Date.now();
    const listId = this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT INTO lists (scope, name, normalized_name, description, created_by, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(parsed.scope, parsed.name, normalized, parsed.description, parsed.createdBy, now, now);
      const id = Number(info.lastInsertRowid);
      if (parsed.items.length > 0) {
        const insertItem = this.db.prepare(
          `INSERT INTO list_items (list_id, text, done, created_by, created_by_name, created_at_ms, completed_at_ms)
           VALUES (?, ?, 0, ?, ?, ?, NULL)`,
        );
        for (const itemText of parsed.items) {
          insertItem.run(id, itemText, parsed.createdBy, parsed.createdByName, now);
        }
      }
      return id;
    })();

    return this.getListWithItems(listId)!;
  }

  getList(id: number): ListRecord | null {
    const row = this.db
      .prepare(`${LIST_WITH_COUNTS_SELECT} WHERE l.id = ? GROUP BY l.id`)
      .get(id) as ListRow | undefined;
    return row ? mapListRow(row) : null;
  }

  getListWithItems(id: number): ListWithItems | null {
    const list = this.getList(id);
    if (!list) return null;
    const items = this.getItems(id);
    return { ...list, items };
  }

  getItems(listId: number): ListItemRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM list_items
         WHERE list_id = ?
         ORDER BY done ASC, id ASC`,
      )
      .all(listId) as ListItemRow[];
    return rows.map(mapItemRow);
  }

  getItem(itemId: number): ListItemRecord | null {
    const row = this.db.prepare('SELECT * FROM list_items WHERE id = ?').get(itemId) as
      | ListItemRow
      | undefined;
    return row ? mapItemRow(row) : null;
  }

  findByName(
    name: string,
    options: { scope: string; includeGlobal?: boolean },
  ): ListRecord | null {
    const normalized = normalizeListName(name);
    if (!normalized) return null;

    // Prefer exact scope match first, then global if allowed
    const direct = this.db
      .prepare(
        `${LIST_WITH_COUNTS_SELECT}
         WHERE l.scope = ? AND l.normalized_name = ?
         GROUP BY l.id`,
      )
      .get(options.scope, normalized) as ListRow | undefined;
    if (direct) return mapListRow(direct);

    if (options.includeGlobal && options.scope !== 'global') {
      const globalMatch = this.db
        .prepare(
          `${LIST_WITH_COUNTS_SELECT}
           WHERE l.scope = 'global' AND l.normalized_name = ?
           GROUP BY l.id`,
        )
        .get(normalized) as ListRow | undefined;
      if (globalMatch) return mapListRow(globalMatch);
    }

    return null;
  }

  listLists(options?: {
    scope?: string;
    includeGlobal?: boolean;
    withItems?: boolean;
    limit?: number;
  }): ListWithItems[] {
    const safeLimit = Math.max(1, Math.min(200, options?.limit ?? 100));
    const scope = options?.scope?.trim();
    const includeGlobal = options?.includeGlobal ?? false;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (scope) {
      if (includeGlobal && scope !== 'global') {
        conditions.push("(l.scope = ? OR l.scope = 'global')");
        params.push(scope);
      } else {
        conditions.push('l.scope = ?');
        params.push(scope);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `${LIST_WITH_COUNTS_SELECT}
         ${whereClause}
         GROUP BY l.id
         ORDER BY CASE WHEN l.scope = 'global' THEN 1 ELSE 0 END, l.updated_at_ms DESC, l.id DESC
         LIMIT ?`,
      )
      .all(...params, safeLimit) as ListRow[];

    const lists = rows.map(mapListRow);
    if (options?.withItems === false || lists.length === 0) {
      return lists.map((l) => ({ ...l, items: [] }));
    }

    const listIds = lists.map((l) => l.id);
    const placeholders = listIds.map(() => '?').join(', ');
    const itemRows = this.db
      .prepare(
        `SELECT * FROM list_items
         WHERE list_id IN (${placeholders})
         ORDER BY done ASC, id ASC`,
      )
      .all(...listIds) as ListItemRow[];

    const itemsByList = new Map<number, ListItemRecord[]>();
    for (const row of itemRows) {
      const mapped = mapItemRow(row);
      const arr = itemsByList.get(mapped.listId);
      if (arr) arr.push(mapped);
      else itemsByList.set(mapped.listId, [mapped]);
    }

    return lists.map((l) => ({ ...l, items: itemsByList.get(l.id) ?? [] }));
  }

  updateList(id: number, patch: z.input<typeof listUpdateSchema>): ListWithItems | null {
    const existing = this.getList(id);
    if (!existing) return null;
    const validated = listUpdateSchema.parse(patch);

    const nextScope = validated.scope ?? existing.scope;
    const nextName = validated.name ?? existing.name;
    const nextNormalized = normalizeListName(nextName);
    const nextDescription = validated.description ?? existing.description;

    const conflict = this.db
      .prepare('SELECT id FROM lists WHERE scope = ? AND normalized_name = ? AND id != ?')
      .get(nextScope, nextNormalized, id) as { id: number } | undefined;
    if (conflict) {
      throw new Error(`A list named "${nextName}" already exists in that scope.`);
    }

    this.db
      .prepare(
        `UPDATE lists
         SET scope = ?, name = ?, normalized_name = ?, description = ?, updated_at_ms = ?
         WHERE id = ?`,
      )
      .run(nextScope, nextName, nextNormalized, nextDescription, Date.now(), id);

    return this.getListWithItems(id);
  }

  deleteList(id: number): boolean {
    const info = this.db.prepare('DELETE FROM lists WHERE id = ?').run(id);
    return info.changes > 0;
  }

  addItems(
    listId: number,
    items: string[],
    createdBy: string = 'admin',
    createdByName: string = '',
  ): ListItemRecord[] {
    const list = this.getList(listId);
    if (!list) {
      throw new Error(`List #${listId} not found.`);
    }
    const clean = items.map((s) => s.trim()).filter(Boolean).slice(0, 100);
    if (clean.length === 0) return [];

    const now = Date.now();
    const addedIds: number[] = [];
    this.db.transaction(() => {
      const insert = this.db.prepare(
        `INSERT INTO list_items (list_id, text, done, created_by, created_by_name, created_at_ms, completed_at_ms)
         VALUES (?, ?, 0, ?, ?, ?, NULL)`,
      );
      for (const text of clean) {
        const info = insert.run(listId, text.slice(0, 500), createdBy, createdByName, now);
        addedIds.push(Number(info.lastInsertRowid));
      }
      this.db.prepare('UPDATE lists SET updated_at_ms = ? WHERE id = ?').run(now, listId);
    })();

    return addedIds.map((id) => this.getItem(id)!).filter(Boolean);
  }

  updateItem(
    itemId: number,
    patch: z.input<typeof listItemUpdateSchema>,
  ): ListItemRecord | null {
    const existing = this.getItem(itemId);
    if (!existing) return null;
    const validated = listItemUpdateSchema.parse(patch);

    const nextText = validated.text ?? existing.text;
    const nextDone = validated.done !== undefined ? validated.done : existing.done;
    const now = Date.now();
    const nextCompletedAt =
      validated.done !== undefined
        ? nextDone
          ? now
          : null
        : existing.completedAtMs;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE list_items
           SET text = ?, done = ?, completed_at_ms = ?
           WHERE id = ?`,
        )
        .run(nextText, nextDone ? 1 : 0, nextCompletedAt, itemId);
      this.db.prepare('UPDATE lists SET updated_at_ms = ? WHERE id = ?').run(now, existing.listId);
    })();

    return this.getItem(itemId);
  }

  deleteItem(itemId: number): boolean {
    const existing = this.getItem(itemId);
    if (!existing) return false;
    const info = this.db.transaction(() => {
      const res = this.db.prepare('DELETE FROM list_items WHERE id = ?').run(itemId);
      if (res.changes > 0) {
        this.db
          .prepare('UPDATE lists SET updated_at_ms = ? WHERE id = ?')
          .run(Date.now(), existing.listId);
      }
      return res;
    })();
    return info.changes > 0;
  }

  clearCompleted(listId: number): number {
    const info = this.db.transaction(() => {
      const res = this.db
        .prepare('DELETE FROM list_items WHERE list_id = ? AND done = 1')
        .run(listId);
      if (res.changes > 0) {
        this.db.prepare('UPDATE lists SET updated_at_ms = ? WHERE id = ?').run(Date.now(), listId);
      }
      return res;
    })();
    return info.changes;
  }

  findItemInListByText(listId: number, textQuery: string): ListItemRecord | null {
    const q = textQuery.trim().toLowerCase();
    if (!q) return null;
    const items = this.getItems(listId);
    const exact = items.find((i) => i.text.trim().toLowerCase() === q);
    if (exact) return exact;
    const partial = items.find((i) => i.text.toLowerCase().includes(q));
    return partial ?? null;
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM lists').get() as { count: number };
    return row.count;
  }
}
