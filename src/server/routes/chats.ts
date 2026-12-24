import { Hono } from 'hono';
import {
  chatCreateSchema,
  chatUpdateSchema,
  type ChatsStore,
} from '../../features/chats.js';
import type { AppEnv } from '../middleware.js';
import { parseJsonBody } from '../http.js';

export function createChatRoutes(chats: ChatsStore) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    return c.json({ chats: chats.list() });
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, chatCreateSchema, 'Invalid chat payload');
    if (!parsed.ok) return parsed.response;
    if (chats.get(parsed.data.jid)) {
      return c.json({ error: 'Chat already exists' }, 409);
    }
    const chat = chats.create(parsed.data);
    return c.json({ chat }, 201);
  });

  app.patch('/:jid', async (c) => {
    const jid = decodeURIComponent(c.req.param('jid'));
    const parsed = await parseJsonBody(c, chatUpdateSchema, 'Invalid update payload');
    if (!parsed.ok) return parsed.response;
    const updated = chats.update(jid, parsed.data);
    if (!updated) {
      return c.json({ error: 'Chat not found' }, 404);
    }
    return c.json({ chat: updated });
  });

  app.delete('/:jid', (c) => {
    const jid = decodeURIComponent(c.req.param('jid'));
    const deleted = chats.delete(jid);
    if (!deleted) {
      return c.json({ error: 'Chat not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}
