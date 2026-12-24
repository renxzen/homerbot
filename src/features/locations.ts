import type { Db } from '../db/index.js';
import type { MemberLocationRecord } from '../types.js';
import { normalizeJidBase, normalizeJidToPhone } from '../wa/parser.js';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface MemberLocationRow {
  member_key: string;
  lid_jid: string | null;
  display_name: string | null;
  latitude: number;
  longitude: number;
  label: string | null;
  updated_at_ms: number;
  confirmed_at_ms: number;
}

function mapRow(row: MemberLocationRow): MemberLocationRecord {
  return {
    memberKey: row.member_key,
    lidJid: row.lid_jid,
    displayName: row.display_name,
    latitude: row.latitude,
    longitude: row.longitude,
    label: row.label,
    updatedAtMs: row.updated_at_ms,
    confirmedAtMs: row.confirmed_at_ms,
  };
}

export function extractLidJid(
  jid: string | null | undefined,
  altJid?: string | null,
): string | null {
  for (const candidate of [jid, altJid]) {
    if (!candidate) continue;
    const base = normalizeJidBase(candidate);
    if (base.endsWith('@lid')) return base;
  }
  return null;
}

export function resolveMemberKey(
  jid: string | null | undefined,
  altJid?: string | null,
): string {
  const phone = normalizeJidToPhone(jid) ?? normalizeJidToPhone(altJid);
  if (phone) return phone;
  if (jid && jid.trim()) return normalizeJidBase(jid);
  if (altJid && altJid.trim()) return normalizeJidBase(altJid);
  return 'unknown';
}

export function isLocationFresh(
  record: Pick<MemberLocationRecord, 'confirmedAtMs'>,
  ttlDays: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(ttlDays) || ttlDays <= 0) return true;
  return nowMs - record.confirmedAtMs <= ttlDays * MS_PER_DAY;
}

export function getLocationAgeDays(
  record: Pick<MemberLocationRecord, 'confirmedAtMs'>,
  nowMs: number = Date.now(),
): number {
  const diffMs = Math.max(0, nowMs - record.confirmedAtMs);
  return Math.floor(diffMs / MS_PER_DAY);
}

export class MemberLocationStore {
  constructor(private readonly db: Db) {}

  getByKey(memberKey: string): MemberLocationRecord | null {
    const row = this.db
      .prepare('SELECT * FROM member_locations WHERE member_key = ?')
      .get(memberKey) as MemberLocationRow | undefined;
    return row ? mapRow(row) : null;
  }

  getByIdentity(
    jid: string | null | undefined,
    altJid?: string | null,
  ): MemberLocationRecord | null {
    const key = resolveMemberKey(jid, altJid);
    if (key && key !== 'unknown') {
      const byKey = this.getByKey(key);
      if (byKey) return byKey;
    }

    const lidJid = extractLidJid(jid, altJid);
    if (lidJid) {
      const row = this.db
        .prepare('SELECT * FROM member_locations WHERE lid_jid = ? LIMIT 1')
        .get(lidJid) as MemberLocationRow | undefined;
      if (row) return mapRow(row);
    }

    return null;
  }

  findByDisplayName(query: string): MemberLocationRecord[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];

    const exact = this.db
      .prepare('SELECT * FROM member_locations WHERE lower(display_name) = ?')
      .all(trimmed) as MemberLocationRow[];
    if (exact.length > 0) return exact.map(mapRow);

    const partial = this.db
      .prepare('SELECT * FROM member_locations WHERE lower(display_name) LIKE ?')
      .all(`%${trimmed}%`) as MemberLocationRow[];
    return partial.map(mapRow);
  }

  upsert(input: {
    memberKey: string;
    lidJid?: string | null;
    displayName?: string | null;
    latitude: number;
    longitude: number;
    label?: string | null;
    nowMs?: number;
  }): MemberLocationRecord {
    const now = input.nowMs ?? Date.now();
    const cleanName = input.displayName?.trim() || null;
    const cleanLabel = input.label?.trim().slice(0, 200) || null;
    const cleanLid = input.lidJid?.trim() ? normalizeJidBase(input.lidJid) : null;

    const tx = this.db.transaction(() => {
      // If a member previously saved under an @lid key and we now know their phone key, remove the stale LID row.
      if (cleanLid && cleanLid !== input.memberKey) {
        this.db.prepare('DELETE FROM member_locations WHERE member_key = ?').run(cleanLid);
      }
      this.db
        .prepare(
          `INSERT INTO member_locations (
             member_key, lid_jid, display_name, latitude, longitude, label, updated_at_ms, confirmed_at_ms
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(member_key) DO UPDATE SET
             lid_jid = COALESCE(excluded.lid_jid, member_locations.lid_jid),
             display_name = COALESCE(excluded.display_name, member_locations.display_name),
             latitude = excluded.latitude,
             longitude = excluded.longitude,
             label = excluded.label,
             updated_at_ms = excluded.updated_at_ms,
             confirmed_at_ms = excluded.confirmed_at_ms`,
        )
        .run(
          input.memberKey,
          cleanLid,
          cleanName,
          input.latitude,
          input.longitude,
          cleanLabel,
          now,
          now,
        );
    });
    tx();

    return this.getByKey(input.memberKey)!;
  }

  confirm(memberKey: string, nowMs: number = Date.now()): MemberLocationRecord | null {
    const info = this.db
      .prepare('UPDATE member_locations SET confirmed_at_ms = ? WHERE member_key = ?')
      .run(nowMs, memberKey);
    if (info.changes === 0) return null;
    return this.getByKey(memberKey);
  }

  copyFrom(input: {
    source: MemberLocationRecord;
    targetMemberKey: string;
    targetLidJid?: string | null;
    targetDisplayName?: string | null;
    nowMs?: number;
  }): MemberLocationRecord {
    return this.upsert({
      memberKey: input.targetMemberKey,
      lidJid: input.targetLidJid,
      displayName: input.targetDisplayName,
      latitude: input.source.latitude,
      longitude: input.source.longitude,
      label: input.source.label,
      nowMs: input.nowMs,
    });
  }

  delete(memberKey: string): boolean {
    const info = this.db
      .prepare('DELETE FROM member_locations WHERE member_key = ?')
      .run(memberKey);
    return info.changes > 0;
  }
}
