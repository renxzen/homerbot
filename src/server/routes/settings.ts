import { Hono } from 'hono';
import { z } from 'zod';
import {
  runtimeSettingsUpdateSchema,
  type SettingsStore,
} from '../../features/settings.js';
import {
  modelProfileCreateSchema,
  modelProfileUpdateSchema,
  type ModelProfilesStore,
} from '../../features/model-profiles.js';
import { optionalEffortSchema } from '../../features/validation.js';
import type { OpenRouterClient } from '../../llm/openrouter.js';
import type { ReasoningEffort } from '../../types.js';
import type { AppEnv } from '../middleware.js';
import { parseJsonBody } from '../http.js';

const testModelSchema = z.object({
  model: z.string().trim().min(1).max(200),
  effort: optionalEffortSchema,
});

export function createSettingsRoutes(
  settings: SettingsStore,
  openrouter: OpenRouterClient,
  modelProfiles?: ModelProfilesStore,
) {
  const app = new Hono<AppEnv>();

  app.get('/settings', (c) => {
    return c.json(settings.toResponse());
  });

  app.put('/settings', async (c) => {
    const parsed = await parseJsonBody(
      c,
      runtimeSettingsUpdateSchema,
      'Invalid settings (note: API keys and secrets are .env-only and cannot be changed here)',
    );
    if (!parsed.ok) return parsed.response;
    settings.update(parsed.data);
    return c.json(settings.toResponse());
  });

  app.get('/models', async (c) => {
    const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
    try {
      const models = await openrouter.listModels(refresh);
      return c.json({ models, cached: !refresh });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to load OpenRouter models' },
        502,
      );
    }
  });

  app.get('/models/decisions', async (c) => {
    const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
    try {
      const models = await openrouter.listDecisionModels(refresh);
      return c.json({ models, cached: !refresh });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to load OpenRouter decision models' },
        502,
      );
    }
  });

  app.post('/models/test', async (c) => {
    const parsed = await parseJsonBody(c, testModelSchema, 'Model ID is required', {
      fixedError: true,
    });
    if (!parsed.ok) return parsed.response;
    const options = modelProfiles
      ? modelProfiles.resolveRequestOptions(
          parsed.data.model,
          (parsed.data.effort ?? null) as ReasoningEffort | null,
        )
      : undefined;
    const result = await openrouter.testModel(parsed.data.model, options);
    return c.json(result, result.ok ? 200 : 502);
  });

  // Model Profiles CRUD
  app.get('/model-profiles', (c) => {
    return c.json({ profiles: modelProfiles ? modelProfiles.list() : [] });
  });

  app.post('/model-profiles', async (c) => {
    if (!modelProfiles) return c.json({ error: 'Model profiles unavailable' }, 500);
    const parsed = await parseJsonBody(c, modelProfileCreateSchema, 'Invalid model profile payload');
    if (!parsed.ok) return parsed.response;
    if (modelProfiles.get(parsed.data.modelId)) {
      return c.json({ error: 'A profile for this model ID already exists' }, 409);
    }
    const profile = modelProfiles.create(parsed.data);
    return c.json({ profile }, 201);
  });

  app.put('/model-profiles/:modelId', async (c) => {
    if (!modelProfiles) return c.json({ error: 'Model profiles unavailable' }, 500);
    const modelId = decodeURIComponent(c.req.param('modelId'));
    const parsed = await parseJsonBody(c, modelProfileUpdateSchema, 'Invalid model profile update');
    if (!parsed.ok) return parsed.response;
    const updated = modelProfiles.update(modelId, parsed.data);
    if (!updated) return c.json({ error: 'Model profile not found' }, 404);
    return c.json({ profile: updated });
  });

  app.delete('/model-profiles/:modelId', (c) => {
    if (!modelProfiles) return c.json({ error: 'Model profiles unavailable' }, 500);
    const modelId = decodeURIComponent(c.req.param('modelId'));
    const deleted = modelProfiles.delete(modelId);
    if (!deleted) return c.json({ error: 'Model profile not found' }, 404);
    return c.json({ ok: true });
  });

  return app;
}
