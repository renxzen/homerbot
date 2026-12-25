import { Hono } from 'hono';
import {
  reminderCreateSchema,
  reminderUpdateSchema,
  type ReminderStore,
} from '../../features/reminders.js';
import type { ReminderStatus } from '../../types.js';
import type { SettingsStore } from '../../features/settings.js';
import type { ListsStore } from '../../features/lists.js';
import type { AppEnv } from '../middleware.js';
import { parseIntId, parseJsonBody, parseLimitQuery } from '../http.js';

export function createReminderRoutes(
  reminders: ReminderStore,
  settings: SettingsStore,
  lists?: ListsStore,
) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const statusParam = c.req.query('status');
    const status = (
      statusParam && ['pending', 'sent', 'cancelled'].includes(statusParam)
        ? statusParam
        : undefined
    ) as ReminderStatus | undefined;
    const chatJid = c.req.query('chatJid') || undefined;
    const items = reminders.list({
      status,
      chatJid,
      limit: parseLimitQuery(c, 100),
    });
    return c.json({ reminders: items });
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, reminderCreateSchema, 'Invalid reminder payload', {
      merge: (input) => ({
        ...input,
        timezone: input.timezone || settings.get().timezone,
        creatorJid: input.creatorJid || c.get('session').username,
      }),
    });
    if (!parsed.ok) return parsed.response;
    if (parsed.data.listId != null && lists && !lists.getList(parsed.data.listId)) {
      return c.json({ error: `List #${parsed.data.listId} not found` }, 400);
    }
    const reminder = reminders.create(parsed.data);
    return c.json({ reminder }, 201);
  });

  app.patch('/:id', async (c) => {
    const idRes = parseIntId(c, 'reminder ID');
    if (!idRes.ok) return idRes.response;
    const parsed = await parseJsonBody(c, reminderUpdateSchema, 'Invalid update payload');
    if (!parsed.ok) return parsed.response;
    if (parsed.data.listId != null && lists && !lists.getList(parsed.data.listId)) {
      return c.json({ error: `List #${parsed.data.listId} not found` }, 400);
    }
    const updated = reminders.update(idRes.id, parsed.data);
    if (!updated) return c.json({ error: 'Reminder not found' }, 404);
    return c.json({ reminder: updated });
  });

  app.delete('/:id', (c) => {
    const idRes = parseIntId(c, 'reminder ID');
    if (!idRes.ok) return idRes.response;
    const ok = reminders.delete(idRes.id);
    if (!ok) return c.json({ error: 'Reminder not found' }, 404);
    return c.json({ ok: true });
  });

  return app;
}
