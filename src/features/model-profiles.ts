import { z } from 'zod';
import type { Db } from '../db/index.js';
import type { ModelProfileRecord, ReasoningEffort } from '../types.js';
import { reasoningEffortEnum } from './validation.js';

const SAFE_BODY_OVERRIDE_KEYS = new Set([
  'provider',
  'service_tier',
  'reasoning',
  'top_p',
  'top_k',
  'frequency_penalty',
  'presence_penalty',
  'repetition_penalty',
]);

const effortEnum = reasoningEffortEnum;
const activeEffortEnum = z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

export function sanitizeBodyOverrides(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SAFE_BODY_OVERRIDE_KEYS.has(k) && v !== undefined) {
      clean[k] = v;
    }
  }
  return clean;
}

export const modelProfileCreateSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    supportsVision: z.boolean().optional().default(false),
    supportsTools: z.boolean().optional().default(true),
    reasoningSupported: z.boolean().optional().default(false),
    reasoningToggle: z.boolean().optional().default(false),
    allowedEfforts: z.array(activeEffortEnum).optional().default([]),
    defaultEffort: effortEnum.nullable().optional().default(null),
    bodyOverrides: z.record(z.unknown()).optional().default({}),
  })
  .strict();

export const modelProfileUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    supportsVision: z.boolean().optional(),
    supportsTools: z.boolean().optional(),
    reasoningSupported: z.boolean().optional(),
    reasoningToggle: z.boolean().optional(),
    allowedEfforts: z.array(activeEffortEnum).optional(),
    defaultEffort: effortEnum.nullable().optional(),
    bodyOverrides: z.record(z.unknown()).optional(),
  })
  .strict();

interface ModelProfileRow {
  model_id: string;
  name: string;
  supports_vision: number;
  supports_tools: number;
  reasoning_supported: number;
  reasoning_toggle: number;
  allowed_efforts_json: string;
  default_effort: ReasoningEffort | null;
  body_overrides_json: string;
  created_at_ms: number;
  updated_at_ms: number;
}

function mapRow(row: ModelProfileRow): ModelProfileRecord {
  let allowedEfforts: Array<Exclude<ReasoningEffort, 'off'>> = [];
  try {
    const parsed = JSON.parse(row.allowed_efforts_json);
    if (Array.isArray(parsed)) {
      allowedEfforts = parsed.filter((v): v is Exclude<ReasoningEffort, 'off'> =>
        ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(v)),
      );
    }
  } catch {
    allowedEfforts = [];
  }

  let bodyOverrides: Record<string, unknown> = {};
  try {
    bodyOverrides = sanitizeBodyOverrides(JSON.parse(row.body_overrides_json));
  } catch {
    bodyOverrides = {};
  }

  return {
    modelId: row.model_id,
    name: row.name,
    supportsVision: Boolean(row.supports_vision),
    supportsTools: Boolean(row.supports_tools),
    reasoningSupported: Boolean(row.reasoning_supported),
    reasoningToggle: Boolean(row.reasoning_toggle),
    allowedEfforts,
    defaultEffort: row.default_effort,
    bodyOverrides,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

export class ModelProfilesStore {
  constructor(private readonly db: Db) {}

  list(): ModelProfileRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM model_profiles ORDER BY name ASC, model_id ASC')
      .all() as ModelProfileRow[];
    return rows.map(mapRow);
  }

  get(modelId: string): ModelProfileRecord | null {
    const row = this.db
      .prepare('SELECT * FROM model_profiles WHERE model_id = ?')
      .get(modelId) as ModelProfileRow | undefined;
    return row ? mapRow(row) : null;
  }

  create(input: z.input<typeof modelProfileCreateSchema>): ModelProfileRecord {
    const parsed = modelProfileCreateSchema.parse(input);
    const now = Date.now();
    const safeOverrides = sanitizeBodyOverrides(parsed.bodyOverrides);
    this.db
      .prepare(
        `INSERT INTO model_profiles (
          model_id, name, supports_vision, supports_tools,
          reasoning_supported, reasoning_toggle, allowed_efforts_json,
          default_effort, body_overrides_json, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.modelId,
        parsed.name,
        parsed.supportsVision ? 1 : 0,
        parsed.supportsTools ? 1 : 0,
        parsed.reasoningSupported ? 1 : 0,
        parsed.reasoningToggle ? 1 : 0,
        JSON.stringify([...new Set(parsed.allowedEfforts)]),
        parsed.defaultEffort,
        JSON.stringify(safeOverrides),
        now,
        now,
      );
    return this.get(parsed.modelId)!;
  }

  update(
    modelId: string,
    patch: z.input<typeof modelProfileUpdateSchema>,
  ): ModelProfileRecord | null {
    const existing = this.get(modelId);
    if (!existing) return null;
    const validated = modelProfileUpdateSchema.parse(patch);

    const next: ModelProfileRecord = {
      ...existing,
      name: validated.name ?? existing.name,
      supportsVision: validated.supportsVision ?? existing.supportsVision,
      supportsTools: validated.supportsTools ?? existing.supportsTools,
      reasoningSupported: validated.reasoningSupported ?? existing.reasoningSupported,
      reasoningToggle: validated.reasoningToggle ?? existing.reasoningToggle,
      allowedEfforts:
        validated.allowedEfforts !== undefined
          ? [...new Set(validated.allowedEfforts)]
          : existing.allowedEfforts,
      defaultEffort:
        validated.defaultEffort !== undefined ? validated.defaultEffort : existing.defaultEffort,
      bodyOverrides:
        validated.bodyOverrides !== undefined
          ? sanitizeBodyOverrides(validated.bodyOverrides)
          : existing.bodyOverrides,
      updatedAtMs: Date.now(),
    };

    this.db
      .prepare(
        `UPDATE model_profiles SET
          name = ?, supports_vision = ?, supports_tools = ?,
          reasoning_supported = ?, reasoning_toggle = ?, allowed_efforts_json = ?,
          default_effort = ?, body_overrides_json = ?, updated_at_ms = ?
         WHERE model_id = ?`,
      )
      .run(
        next.name,
        next.supportsVision ? 1 : 0,
        next.supportsTools ? 1 : 0,
        next.reasoningSupported ? 1 : 0,
        next.reasoningToggle ? 1 : 0,
        JSON.stringify(next.allowedEfforts),
        next.defaultEffort,
        JSON.stringify(next.bodyOverrides),
        next.updatedAtMs,
        modelId,
      );

    return this.get(modelId);
  }

  delete(modelId: string): boolean {
    const info = this.db.prepare('DELETE FROM model_profiles WHERE model_id = ?').run(modelId);
    return info.changes > 0;
  }

  resolveRequestOptions(
    modelId: string,
    effortOverride?: ReasoningEffort | null,
  ): {
    reasoning?: { enabled?: boolean; effort?: Exclude<ReasoningEffort, 'off'> };
    bodyOverrides: Record<string, unknown>;
  } {
    const profile = this.get(modelId);
    const bodyOverrides = profile ? sanitizeBodyOverrides(profile.bodyOverrides) : {};
    const effectiveEffort = effortOverride ?? profile?.defaultEffort ?? null;

    if (!effectiveEffort) {
      return { bodyOverrides };
    }

    if (effectiveEffort === 'off') {
      if (profile && !profile.reasoningToggle) {
        return { bodyOverrides };
      }
      return {
        reasoning: { enabled: false },
        bodyOverrides,
      };
    }

    // If profile exists with an explicit allowlist, clamp/ignore unsupported effort values cleanly
    if (profile && profile.allowedEfforts.length > 0 && !profile.allowedEfforts.includes(effectiveEffort)) {
      const fallback = profile.defaultEffort && profile.defaultEffort !== 'off'
        ? profile.defaultEffort
        : undefined;
      return fallback
        ? { reasoning: { effort: fallback }, bodyOverrides }
        : { bodyOverrides };
    }

    if (profile && !profile.reasoningSupported) {
      return { bodyOverrides };
    }

    return {
      reasoning: { effort: effectiveEffort },
      bodyOverrides,
    };
  }
}
