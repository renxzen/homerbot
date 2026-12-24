import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  AuthService,
  LoginRateLimiter,
  SESSION_COOKIE_NAME,
} from '../auth.js';
import type { AppConfig } from '../../config.js';
import { createRequireAuth, getClientIp, type AppEnv } from '../middleware.js';
import { parseJsonBody } from '../http.js';

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

export function createAuthRoutes(
  auth: AuthService,
  rateLimiter: LoginRateLimiter,
  config: AppConfig,
) {
  const app = new Hono<AppEnv>();
  const requireAuth = createRequireAuth(auth);

  app.get('/me', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    const session = auth.validateSession(token);
    if (!session) {
      return c.json({ authenticated: false });
    }
    return c.json({
      authenticated: true,
      user: { id: session.userId, username: session.username },
    });
  });

  app.post('/login', async (c) => {
    const ip = getClientIp(c);
    if (rateLimiter.isBlocked(ip)) {
      const retryAfter = rateLimiter.getRetryAfterSec(ip);
      c.header('Retry-After', String(retryAfter));
      return c.json(
        { error: `Too many failed attempts. Try again in ${retryAfter}s.` },
        429,
      );
    }

    const parsed = await parseJsonBody(c, loginSchema, 'Username and password are required', {
      fixedError: true,
    });
    if (!parsed.ok) return parsed.response;

    const user = await auth.verifyCredentials(parsed.data.username, parsed.data.password);
    if (!user) {
      rateLimiter.recordFailure(ip);
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    rateLimiter.reset(ip);
    const session = auth.createSession(user.id, c.req.header('user-agent'));
    setCookie(c, SESSION_COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.dashboardSecureCookie,
      path: '/',
      expires: new Date(session.expiresAtMs),
    });

    return c.json({ user: { id: user.id, username: user.username } });
  });

  app.post('/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    auth.revokeSession(token);
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ ok: true });
  });

  app.post('/password', requireAuth, async (c) => {
    const parsed = await parseJsonBody(c, changePasswordSchema, 'Invalid password input');
    if (!parsed.ok) return parsed.response;
    const session = c.get('session');
    const result = await auth.changePassword(
      session.userId,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      session.tokenHash,
    );
    if (!result.ok) {
      return c.json({ error: result.error ?? 'Could not change password' }, 400);
    }
    return c.json({ ok: true });
  });

  return app;
}
