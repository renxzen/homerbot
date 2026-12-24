import { Hono } from 'hono';
import type { ActivityStore } from '../../features/activity.js';
import type { AppEnv } from '../middleware.js';
import { parseLimitQuery } from '../http.js';

export function createActivityRoutes(activity: ActivityStore) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const category = c.req.query('category') || undefined;
    return c.json({ logs: activity.list(parseLimitQuery(c, 100), category) });
  });

  return app;
}
