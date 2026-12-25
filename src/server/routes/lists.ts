import { Hono } from 'hono';
import {
  listCreateSchema,
  listItemAddSchema,
  listItemUpdateSchema,
  listUpdateSchema,
  type ListsStore,
} from '../../features/lists.js';
import type { AppEnv } from '../middleware.js';
import { parseIntId, parseJsonBody, parseLimitQuery } from '../http.js';

export function createListRoutes(lists: ListsStore) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const scope = c.req.query('scope') || undefined;
    const includeGlobal = c.req.query('includeGlobal') === 'true';
    const limit = parseLimitQuery(c, 100, 200);
    const items = lists.listLists({ scope, includeGlobal, withItems: true, limit });
    return c.json({ lists: items });
  });

  app.get('/:id', (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const list = lists.getListWithItems(idRes.id);
    if (!list) return c.json({ error: 'List not found' }, 404);
    return c.json({ list });
  });

  app.post('/', async (c) => {
    const username = c.get('session').username;
    const parsed = await parseJsonBody(c, listCreateSchema, 'Invalid list payload', {
      merge: (raw) => ({ ...raw, createdBy: username, createdByName: username }),
    });
    if (!parsed.ok) return parsed.response;
    try {
      const list = lists.createList(parsed.data);
      return c.json({ list }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Failed to create list' }, 409);
    }
  });

  app.patch('/:id', async (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, listUpdateSchema, 'Invalid list update payload');
    if (!parsed.ok) return parsed.response;
    try {
      const updated = lists.updateList(idRes.id, parsed.data);
      if (!updated) return c.json({ error: 'List not found' }, 404);
      return c.json({ list: updated });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Failed to update list' }, 409);
    }
  });

  app.delete('/:id', (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const ok = lists.deleteList(idRes.id);
    if (!ok) return c.json({ error: 'List not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/:id/items', async (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const username = c.get('session').username;
    const parsed = await parseJsonBody(c, listItemAddSchema, 'Invalid item payload', {
      merge: (raw) => ({ ...raw, createdBy: username, createdByName: username }),
    });
    if (!parsed.ok) return parsed.response;
    const existing = lists.getList(idRes.id);
    if (!existing) return c.json({ error: 'List not found' }, 404);

    const texts = parsed.data.items ?? (parsed.data.text ? [parsed.data.text] : []);
    const added = lists.addItems(idRes.id, texts, parsed.data.createdBy, parsed.data.createdByName);
    const list = lists.getListWithItems(idRes.id);
    return c.json({ items: added, list }, 201);
  });

  app.patch('/:id/items/:itemId', async (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const itemIdRes = parseIntId(c, 'item ID', 'itemId');
    if (!itemIdRes.ok) return itemIdRes.response;

    const existingItem = lists.getItem(itemIdRes.id);
    if (!existingItem || existingItem.listId !== idRes.id) {
      return c.json({ error: 'List item not found' }, 404);
    }

    const parsed = await parseJsonBody(c, listItemUpdateSchema, 'Invalid item update payload');
    if (!parsed.ok) return parsed.response;
    const updated = lists.updateItem(itemIdRes.id, parsed.data);
    if (!updated) return c.json({ error: 'List item not found' }, 404);
    const list = lists.getListWithItems(idRes.id);
    return c.json({ item: updated, list });
  });

  app.delete('/:id/items/:itemId', (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const itemIdRes = parseIntId(c, 'item ID', 'itemId');
    if (!itemIdRes.ok) return itemIdRes.response;

    const existingItem = lists.getItem(itemIdRes.id);
    if (!existingItem || existingItem.listId !== idRes.id) {
      return c.json({ error: 'List item not found' }, 404);
    }
    lists.deleteItem(itemIdRes.id);
    const list = lists.getListWithItems(idRes.id);
    return c.json({ ok: true, list });
  });

  app.post('/:id/clear-completed', (c) => {
    const idRes = parseIntId(c, 'list ID');
    if (!idRes.ok) return idRes.response;
    const existing = lists.getList(idRes.id);
    if (!existing) return c.json({ error: 'List not found' }, 404);
    const removed = lists.clearCompleted(idRes.id);
    const list = lists.getListWithItems(idRes.id);
    return c.json({ ok: true, removed, list });
  });

  return app;
}
