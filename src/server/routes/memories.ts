import { Hono } from 'hono';
import {
  memoryCreateSchema,
  memoryUpdateSchema,
  type MemoryStore,
} from '../../features/memory.js';
import {
  applyMemoryOptimization,
  memoryOptimizeApplySchema,
  memoryOptimizePreviewSchema,
  previewMemoryOptimization,
} from '../../features/memory-maintenance.js';
import type { OpenRouterClient } from '../../llm/openrouter.js';
import type { SettingsStore } from '../../features/settings.js';
import type { ModelProfilesStore } from '../../features/model-profiles.js';
import type { ActivityStore } from '../../features/activity.js';
import type { AppEnv } from '../middleware.js';
import { parseIntId, parseJsonBody, parseLimitQuery } from '../http.js';

export interface MemoryRouteDeps {
  openrouter?: OpenRouterClient;
  settings?: SettingsStore;
  modelProfiles?: ModelProfilesStore;
  activity?: ActivityStore;
}

export function createMemoryRoutes(memories: MemoryStore, deps: MemoryRouteDeps = {}) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const scope = c.req.query('scope') || undefined;
    const query = c.req.query('q') || undefined;
    const items = memories.list({
      scope,
      query,
      includeGlobal: false,
      limit: parseLimitQuery(c, 100),
    });
    return c.json({ memories: items });
  });

  app.get('/scopes', (c) => {
    return c.json({ scopes: memories.listScopes() });
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, memoryCreateSchema, 'Invalid memory payload', {
      merge: (raw) => ({ ...raw, createdBy: c.get('session').username }),
    });
    if (!parsed.ok) return parsed.response;
    const memory = memories.create(parsed.data);
    return c.json({ memory }, 201);
  });

  app.post('/optimize/preview', async (c) => {
    if (!deps.openrouter || !deps.settings) {
      return c.json({ error: 'Memory optimization is not configured on this server.' }, 503);
    }
    const parsed = await parseJsonBody(c, memoryOptimizePreviewSchema, 'Invalid optimize payload');
    if (!parsed.ok) return parsed.response;
    try {
      const preview = await previewMemoryOptimization({
        scope: parsed.data.scope,
        memories,
        openrouter: deps.openrouter,
        settings: deps.settings.get(),
        modelProfiles: deps.modelProfiles,
      });
      return c.json(preview);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 502);
    }
  });

  app.post('/optimize/apply', async (c) => {
    if (!deps.activity) {
      return c.json({ error: 'Memory optimization is not configured on this server.' }, 503);
    }
    const parsed = await parseJsonBody(c, memoryOptimizeApplySchema, 'Invalid apply payload');
    if (!parsed.ok) return parsed.response;
    const result = applyMemoryOptimization({
      memories,
      activity: deps.activity,
      scope: parsed.data.scope,
      actions: parsed.data.actions,
      actor: c.get('session').username,
    });
    return c.json(result);
  });

  app.patch('/:id', async (c) => {
    const idRes = parseIntId(c, 'memory ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, memoryUpdateSchema, 'Invalid update payload');
    if (!parsed.ok) return parsed.response;
    const updated = memories.update(idRes.id, parsed.data);
    if (!updated) return c.json({ error: 'Memory not found' }, 404);
    return c.json({ memory: updated });
  });

  app.delete('/:id', (c) => {
    const idRes = parseIntId(c, 'memory ID');
    if (!idRes.ok) return idRes.response;
    const ok = memories.delete(idRes.id);
    if (!ok) return c.json({ error: 'Memory not found' }, 404);
    return c.json({ ok: true });
  });

  return app;
}
