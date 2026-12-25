import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { Recurrence, ReminderRecord, ReminderStatus } from '../types.js';
import { isValidTimezone } from './validation.js';

interface ReminderRow {
  id: number;
  chat_jid: string;
  creator_jid: string;
  message: string;
  due_at_ms: number;
  timezone: string;
  recurrence: Recurrence;
  check_context: number;
  list_id: number | null;
  status: ReminderStatus;
  last_error: string | null;
  created_at_ms: number;
  sent_at_ms: number | null;
}

export interface LocalDateTimeParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second?: number; // 0..59
}

function mapRow(row: ReminderRow): ReminderRecord {
  return {
    id: row.id,
    chatJid: row.chat_jid,
    creatorJid: row.creator_jid,
    message: row.message,
    dueAtMs: row.due_at_ms,
    timezone: row.timezone,
    recurrence: row.recurrence,
    checkContext: Boolean(row.check_context),
    listId: row.list_id ?? null,
    status: row.status,
    lastError: row.last_error,
    createdAtMs: row.created_at_ms,
    sentAtMs: row.sent_at_ms,
  };
}

export const reminderCreateSchema = z
  .object({
    chatJid: z.string().trim().min(1).max(120),
    creatorJid: z.string().trim().min(1).max(120).optional().default('admin'),
    message: z.string().trim().min(1).max(2000),
    dueAtMs: z.number().int().positive(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(isValidTimezone, 'Invalid IANA timezone')
      .optional()
      .default('America/Lima'),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']).optional().default('none'),
    checkContext: z.boolean().optional().default(false),
    listId: z.number().int().positive().nullable().optional().default(null),
  })
  .strict();

export const reminderUpdateSchema = z
  .object({
    message: z.string().trim().min(1).max(2000).optional(),
    dueAtMs: z.number().int().positive().optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(isValidTimezone, 'Invalid IANA timezone')
      .optional(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']).optional(),
    checkContext: z.boolean().optional(),
    listId: z.number().int().positive().nullable().optional(),
    status: z.enum(['pending', 'sent', 'cancelled']).optional(),
    chatJid: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

function getLocalParts(utcMs: number, timezone: string): Required<LocalDateTimeParts> {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }

  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: map.hour === 24 ? 0 : (map.hour ?? 0),
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

function getTimezoneOffsetMs(utcMs: number, timezone: string): number {
  const p = getLocalParts(utcMs, timezone);
  const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return localAsUtc - roundedUtc;
}

function partsMatch(a: Required<LocalDateTimeParts>, b: Required<LocalDateTimeParts>): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Converts a wall-clock date/time in an IANA timezone to UTC epoch milliseconds
 * using pure Intl.DateTimeFormat offset refinement (handling DST transitions).
 */
export function resolveLocalDateTimeToUtcMs(
  dateParts: LocalDateTimeParts,
  timezone: string,
): number {
  const target: Required<LocalDateTimeParts> = {
    year: dateParts.year,
    month: dateParts.month,
    day: dateParts.day,
    hour: dateParts.hour,
    minute: dateParts.minute,
    second: dateParts.second ?? 0,
  };

  const targetAsUtc = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    target.second,
  );

  const offset1 = getTimezoneOffsetMs(targetAsUtc, timezone);
  const guess1 = targetAsUtc - offset1;
  if (partsMatch(getLocalParts(guess1, timezone), target)) {
    return guess1;
  }

  const offset2 = getTimezoneOffsetMs(guess1, timezone);
  if (offset2 !== offset1) {
    const guess2 = targetAsUtc - offset2;
    if (partsMatch(getLocalParts(guess2, timezone), target)) {
      return guess2;
    }
  }

  // Spring-forward gap (non-existent local time): prefer forward-shifted guess1.
  return guess1;
}

/**
 * Computes the next occurrence of a recurring reminder in the target IANA timezone.
 * Clamps month-end (e.g. Jan 31 -> Feb 28/29) and leap-day yearly dates (Feb 29 -> Feb 28).
 */
export function computeNextDueMs(
  currentDueMs: number,
  recurrence: Recurrence,
  timezone: string,
): number {
  if (recurrence === 'none') return currentDueMs;

  const tz = isValidTimezone(timezone) ? timezone : 'America/Lima';
  const current = getLocalParts(currentDueMs, tz);

  let target: Required<LocalDateTimeParts>;

  switch (recurrence) {
    case 'daily': {
      const next = new Date(Date.UTC(current.year, current.month - 1, current.day + 1));
      target = {
        year: next.getUTCFullYear(),
        month: next.getUTCMonth() + 1,
        day: next.getUTCDate(),
        hour: current.hour,
        minute: current.minute,
        second: current.second,
      };
      break;
    }
    case 'weekly': {
      const next = new Date(Date.UTC(current.year, current.month - 1, current.day + 7));
      target = {
        year: next.getUTCFullYear(),
        month: next.getUTCMonth() + 1,
        day: next.getUTCDate(),
        hour: current.hour,
        minute: current.minute,
        second: current.second,
      };
      break;
    }
    case 'monthly': {
      const nextYear = current.year + Math.floor(current.month / 12);
      const nextMonth = (current.month % 12) + 1;
      const nextDay = Math.min(current.day, daysInMonth(nextYear, nextMonth));
      target = {
        year: nextYear,
        month: nextMonth,
        day: nextDay,
        hour: current.hour,
        minute: current.minute,
        second: current.second,
      };
      break;
    }
    case 'yearly': {
      const nextYear = current.year + 1;
      const nextDay = Math.min(current.day, daysInMonth(nextYear, current.month));
      target = {
        year: nextYear,
        month: current.month,
        day: nextDay,
        hour: current.hour,
        minute: current.minute,
        second: current.second,
      };
      break;
    }
  }

  return resolveLocalDateTimeToUtcMs(target, tz);
}

export function formatInTimezone(ms: number, timezone: string): string {
  const tz = isValidTimezone(timezone) ? timezone : 'UTC';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(new Date(ms));
}

export class ReminderStore {
  constructor(private readonly db: Db) {}

  create(input: z.input<typeof reminderCreateSchema>): ReminderRecord {
    const parsed = reminderCreateSchema.parse(input);
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT INTO reminders (
          chat_jid, creator_jid, message, due_at_ms, timezone, recurrence,
          check_context, list_id, status, last_error, created_at_ms, sent_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
      )
      .run(
        parsed.chatJid,
        parsed.creatorJid,
        parsed.message,
        parsed.dueAtMs,
        parsed.timezone,
        parsed.recurrence,
        parsed.checkContext ? 1 : 0,
        parsed.listId ?? null,
        now,
      );

    return this.get(Number(info.lastInsertRowid))!;
  }

  get(id: number): ReminderRecord | null {
    const row = this.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as
      | ReminderRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  list(options?: {
    status?: ReminderStatus;
    chatJid?: string;
    limit?: number;
  }): ReminderRecord[] {
    const safeLimit = Math.max(1, Math.min(500, options?.limit ?? 100));
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options?.status) {
      conditions.push('status = ?');
      params.push(options.status);
    }
    if (options?.chatJid) {
      conditions.push('chat_jid = ?');
      params.push(options.chatJid);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM reminders ${whereClause} ORDER BY due_at_ms ASC, id ASC LIMIT ?`)
      .all(...params, safeLimit) as ReminderRow[];
    return rows.map(mapRow);
  }

  update(id: number, patch: z.input<typeof reminderUpdateSchema>): ReminderRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    const validated = reminderUpdateSchema.parse(patch);

    const next = {
      chatJid: validated.chatJid ?? existing.chatJid,
      message: validated.message ?? existing.message,
      dueAtMs: validated.dueAtMs ?? existing.dueAtMs,
      timezone: validated.timezone ?? existing.timezone,
      recurrence: validated.recurrence ?? existing.recurrence,
      checkContext: validated.checkContext ?? existing.checkContext,
      listId: validated.listId !== undefined ? validated.listId : existing.listId,
      status: validated.status ?? existing.status,
    };

    this.db
      .prepare(
        `UPDATE reminders
         SET chat_jid = ?, message = ?, due_at_ms = ?, timezone = ?, recurrence = ?, check_context = ?, list_id = ?, status = ?
         WHERE id = ?`,
      )
      .run(
        next.chatJid,
        next.message,
        next.dueAtMs,
        next.timezone,
        next.recurrence,
        next.checkContext ? 1 : 0,
        next.listId,
        next.status,
        id,
      );

    return this.get(id);
  }

  cancel(id: number, chatJid?: string): ReminderRecord | null {
    const info = chatJid
      ? this.db
          .prepare(
            `UPDATE reminders
             SET status = 'cancelled'
             WHERE id = ? AND chat_jid = ? AND status = 'pending'`,
          )
          .run(id, chatJid)
      : this.db
          .prepare(
            `UPDATE reminders
             SET status = 'cancelled'
             WHERE id = ? AND status = 'pending'`,
          )
          .run(id);

    if (info.changes === 0) return null;
    return this.get(id);
  }

  delete(id: number): boolean {
    const info = this.db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
    return info.changes > 0;
  }

  findDue(nowMs: number, limit: number = 50): ReminderRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM reminders
         WHERE status = 'pending' AND due_at_ms <= ?
         ORDER BY due_at_ms ASC, id ASC
         LIMIT ?`,
      )
      .all(nowMs, safeLimit) as ReminderRow[];
    return rows.map(mapRow);
  }

  markSent(id: number, sentAtMs: number): ReminderRecord | null {
    const tx = this.db.transaction((): ReminderRecord | null => {
      const row = this.db
        .prepare("SELECT * FROM reminders WHERE id = ? AND status = 'pending'")
        .get(id) as ReminderRow | undefined;
      if (!row) return null;

      if (row.recurrence !== 'none') {
        const nextDueMs = computeNextDueMs(row.due_at_ms, row.recurrence, row.timezone);
        const info = this.db
          .prepare(
            `UPDATE reminders
             SET due_at_ms = ?, sent_at_ms = ?, last_error = NULL
             WHERE id = ? AND status = 'pending'`,
          )
          .run(nextDueMs, sentAtMs, id);
        if (info.changes === 0) return null;
      } else {
        const info = this.db
          .prepare(
            `UPDATE reminders
             SET status = 'sent', sent_at_ms = ?, last_error = NULL
             WHERE id = ? AND status = 'pending'`,
          )
          .run(sentAtMs, id);
        if (info.changes === 0) return null;
      }

      return this.get(id);
    });

    return tx();
  }

  markError(id: number, error: string): void {
    this.db
      .prepare('UPDATE reminders SET last_error = ? WHERE id = ?')
      .run(error.slice(0, 500), id);
  }

  countPending(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM reminders WHERE status = 'pending'")
      .get() as { count: number };
    return row.count;
  }
}
