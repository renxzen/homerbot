import type { Context } from 'hono';
import type { z } from 'zod';

export type ParseBodyResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

export async function parseJsonBody<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
  fallbackError: string,
  options?: {
    fixedError?: boolean;
    merge?: (raw: Record<string, unknown>) => Record<string, unknown>;
  },
): Promise<ParseBodyResult<z.infer<S>>> {
  const body = await c.req.json().catch(() => null);
  const input = options?.merge
    ? options.merge(body && typeof body === 'object' ? (body as Record<string, unknown>) : {})
    : body;

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const message = options?.fixedError
      ? fallbackError
      : (parsed.error.issues[0]?.message ?? fallbackError);
    return { ok: false, response: c.json({ error: message }, 400) };
  }
  return { ok: true, data: parsed.data };
}

export function parseIntId(
  c: Context,
  label: string = 'ID',
  paramName: string = 'id',
): { ok: true; id: number } | { ok: false; response: Response } {
  const id = Number(c.req.param(paramName));
  if (!Number.isInteger(id)) {
    return { ok: false, response: c.json({ error: `Invalid ${label}` }, 400) };
  }
  return { ok: true, id };
}

export function parseLimitQuery(
  c: Context,
  defaultLimit: number = 100,
  max?: number,
): number {
  const raw = Number(c.req.query('limit') ?? String(defaultLimit));
  if (!Number.isFinite(raw)) return defaultLimit;
  return max !== undefined ? Math.max(1, Math.min(max, raw)) : raw;
}
