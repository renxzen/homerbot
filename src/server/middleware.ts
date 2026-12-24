import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { AuthService, SESSION_COOKIE_NAME } from './auth.js';

export interface AuthSession {
  userId: number;
  username: string;
  tokenHash: string;
}

export type AppEnv = {
  Variables: {
    session: AuthSession;
  };
};

export function createRequireAuth(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    const session = auth.validateSession(token);
    if (!session) {
      return c.json({ error: 'Authentication required' }, 401);
    }
    c.set('session', session);
    await next();
  };
}

export function createCsrfGuard(configuredOrigin: string): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await next();
      return;
    }

    const origin = c.req.header('origin');
    const host = c.req.header('x-forwarded-host') || c.req.header('host');
    if (origin) {
      try {
        const originUrl = new URL(origin);
        const expectedOrigins = new Set<string>();
        if (configuredOrigin) {
          expectedOrigins.add(new URL(configuredOrigin).origin);
        }
        if (host) {
          const proto = c.req.header('x-forwarded-proto') || originUrl.protocol.replace(':', '');
          expectedOrigins.add(`${proto}://${host}`);
          expectedOrigins.add(`http://${host}`);
          expectedOrigins.add(`https://${host}`);
        }
        if (expectedOrigins.size > 0 && !expectedOrigins.has(originUrl.origin)) {
          return c.json({ error: 'Forbidden origin' }, 403);
        }
      } catch {
        return c.json({ error: 'Invalid origin header' }, 403);
      }
    }

    await next();
  };
}

export function getClientIp(c: Context): string {
  const fwd = c.req.header('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  const real = c.req.header('x-real-ip');
  if (real) return real.trim();
  return 'unknown';
}
