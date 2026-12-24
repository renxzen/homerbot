export function formatUptime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;

  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatDateTimeInTz(
  epochMs: number | null | undefined,
  timeZone = 'America/Lima'
): string {
  if (!epochMs) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: undefined,
      hour12: true,
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleString();
  }
}

export function formatShortTimeInTz(
  epochMs: number | null | undefined,
  timeZone = 'America/Lima'
): string {
  if (!epochMs) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleString();
  }
}

export function formatRelativeTime(targetMs: number, nowMs = Date.now()): string {
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const absSec = Math.abs(diffSec);

  if (absSec < 5) return diffSec >= 0 ? 'just now' : 'moments ago';

  let value: number;
  let unit: string;

  if (absSec < 60) {
    value = absSec;
    unit = 's';
  } else if (absSec < 3600) {
    value = Math.floor(absSec / 60);
    unit = 'm';
  } else if (absSec < 86400) {
    value = Math.floor(absSec / 3600);
    unit = 'h';
  } else {
    value = Math.floor(absSec / 86400);
    unit = 'd';
  }

  return diffSec >= 0 ? `in ${value}${unit}` : `${value}${unit} ago`;
}

export function formatCountdown(expiresAtMs: number, nowMs = Date.now()): string {
  const remainingSec = Math.floor((expiresAtMs - nowMs) / 1000);
  if (remainingSec <= 0) return 'Expired';
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s left`;
  return `${secs}s left`;
}

function getTimeZoneOffsetMs(epochMs: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(epochMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(
    map.year,
    (map.month || 1) - 1,
    map.day || 1,
    hour || 0,
    map.minute || 0,
    map.second || 0
  );
  return asUtc - epochMs;
}

/**
 * Converts a datetime-local string ("YYYY-MM-DDTHH:mm") interpreted in the given IANA timezone
 * into UTC epoch milliseconds.
 */
export function dateTimeLocalToEpochMs(value: string, timeZone: string): number {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return NaN;
  const [, yStr, mStr, dStr, hStr, minStr, sStr] = match;
  const utcGuess = Date.UTC(
    Number(yStr),
    Number(mStr) - 1,
    Number(dStr),
    Number(hStr),
    Number(minStr),
    Number(sStr || '0'),
    0
  );
  try {
    const offset1 = getTimeZoneOffsetMs(utcGuess, timeZone);
    const candidate = utcGuess - offset1;
    const offset2 = getTimeZoneOffsetMs(candidate, timeZone);
    return utcGuess - offset2;
  } catch {
    return new Date(value).getTime();
  }
}

/**
 * Converts UTC epoch milliseconds into a datetime-local string ("YYYY-MM-DDTHH:mm")
 * formatted in the given IANA timezone.
 */
export function epochMsToDateTimeLocal(epochMs: number, timeZone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(new Date(epochMs));
    const map: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    const hour = map.hour === '24' ? '00' : map.hour;
    return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
  } catch {
    const d = new Date(epochMs);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
}

export function shortJid(jid: string | null | undefined): string {
  if (!jid) return '—';
  return jid
    .replace(/@s\.whatsapp\.net$/, '')
    .replace(/@g\.us$/, '')
    .replace(/@lid$/, ' (lid)');
}

export function formatContextLength(ctx: number | null): string {
  if (!ctx) return '—';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}k`;
  return String(ctx);
}

export function formatPricePerMillion(priceStr: string | null): string | null {
  if (!priceStr) return null;
  const num = Number(priceStr);
  if (!Number.isFinite(num) || num <= 0) return null;
  const perM = num * 1_000_000;
  if (perM < 0.01) return `$${perM.toFixed(4)}/M`;
  return `$${perM.toFixed(2)}/M`;
}

export function parseTags(tags: string): string[] {
  return tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

export const COMMON_TIMEZONES = [
  'America/Lima',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Bogota',
  'America/Santiago',
  'America/Buenos_Aires',
  'America/Sao_Paulo',
  'America/Mexico_City',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Berlin',
  'UTC',
  'Asia/Tokyo',
  'Asia/Singapore',
];

export function getTimezoneOptions(...extras: Array<string | null | undefined>): string[] {
  const set = new Set(COMMON_TIMEZONES);
  for (const tz of extras) {
    if (tz) set.add(tz);
  }
  return Array.from(set);
}
