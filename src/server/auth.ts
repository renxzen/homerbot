import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/index.js';

export const SESSION_COOKIE_NAME = 'homerbot_session';

const SCRYPT_KEY_LEN = 64;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function deriveScryptKey(password: string, salt: string, keyLen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLen, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  const saltHex = randomBytes(16).toString('hex');
  const derived = await deriveScryptKey(password, saltHex, SCRYPT_KEY_LEN);
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [algorithm, saltHex, hashHex] = parts;
  if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;

  const expectedBuf = Buffer.from(hashHex, 'hex');
  if (expectedBuf.length === 0) return false;

  try {
    const derived = await deriveScryptKey(password, saltHex, expectedBuf.length);
    if (derived.length !== expectedBuf.length) return false;
    return timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

interface AdminUserRow {
  id: number;
  username: string;
  password_hash: string;
}

interface SessionJoinRow {
  user_id: number;
  username: string;
}

export class AuthService {
  private readonly sessionTtlMs: number;

  constructor(
    private readonly db: Db,
    options: { sessionTtlMs?: number } = {},
  ) {
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  }

  async ensureAdminUser(
    username: string,
    passwordFromEnv: string,
  ): Promise<{ username: string; generatedPassword?: string }> {
    const existing = this.db
      .prepare('SELECT id, username FROM admin_users LIMIT 1')
      .get() as { id: number; username: string } | undefined;

    if (existing) {
      return { username: existing.username };
    }

    let password = passwordFromEnv;
    let generatedPassword: string | undefined;
    if (!password) {
      generatedPassword = randomBytes(15).toString('base64url').slice(0, 20);
      password = generatedPassword;
    }

    const passwordHash = await hashPassword(password);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO admin_users (username, password_hash, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?)`,
      )
      .run(username, passwordHash, now, now);

    return generatedPassword ? { username, generatedPassword } : { username };
  }

  async verifyCredentials(
    username: string,
    password: string,
  ): Promise<{ id: number; username: string } | null> {
    const row = this.db
      .prepare('SELECT id, username, password_hash FROM admin_users WHERE username = ?')
      .get(username) as AdminUserRow | undefined;

    if (!row) return null;

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) return null;

    return { id: row.id, username: row.username };
  }

  createSession(userId: number, userAgent?: string): { token: string; expiresAtMs: number } {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const now = Date.now();
    const expiresAtMs = now + this.sessionTtlMs;

    this.db
      .prepare(
        `INSERT INTO admin_sessions (token_hash, user_id, expires_at_ms, created_at_ms, user_agent)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, userId, expiresAtMs, now, userAgent ?? null);

    return { token, expiresAtMs };
  }

  pruneExpiredSessions(nowMs: number = Date.now()): number {
    const info = this.db
      .prepare('DELETE FROM admin_sessions WHERE expires_at_ms <= ?')
      .run(nowMs);
    return info.changes;
  }

  validateSession(
    token: string | undefined,
  ): { userId: number; username: string; tokenHash: string } | null {
    if (!token) return null;

    const now = Date.now();
    const tokenHash = hashToken(token);
    const row = this.db
      .prepare(
        `SELECT s.user_id, u.username
         FROM admin_sessions s
         INNER JOIN admin_users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at_ms > ?`,
      )
      .get(tokenHash, now) as SessionJoinRow | undefined;

    if (!row) return null;

    return {
      userId: row.user_id,
      username: row.username,
      tokenHash,
    };
  }

  revokeSession(token: string | undefined): void {
    if (!token) return;
    const tokenHash = hashToken(token);
    this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
  }

  revokeOtherSessions(userId: number, keepTokenHash?: string): void {
    if (keepTokenHash) {
      this.db
        .prepare('DELETE FROM admin_sessions WHERE user_id = ? AND token_hash != ?')
        .run(userId, keepTokenHash);
    } else {
      this.db.prepare('DELETE FROM admin_sessions WHERE user_id = ?').run(userId);
    }
  }

  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
    keepTokenHash?: string,
  ): Promise<{ ok: boolean; error?: string }> {
    if (newPassword.length < 8) {
      return { ok: false, error: 'New password must be at least 8 characters long.' };
    }

    const row = this.db
      .prepare('SELECT id, username, password_hash FROM admin_users WHERE id = ?')
      .get(userId) as AdminUserRow | undefined;

    if (!row) {
      return { ok: false, error: 'User not found.' };
    }

    const valid = await verifyPassword(currentPassword, row.password_hash);
    if (!valid) {
      return { ok: false, error: 'Current password is incorrect.' };
    }

    const newHash = await hashPassword(newPassword);
    this.db
      .prepare('UPDATE admin_users SET password_hash = ?, updated_at_ms = ? WHERE id = ?')
      .run(newHash, Date.now(), userId);

    this.revokeOtherSessions(userId, keepTokenHash);
    return { ok: true };
  }
}

export class LoginRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts = 5,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  private getRecent(key: string, now: number): number[] {
    const existing = this.attempts.get(key);
    if (!existing || existing.length === 0) return [];
    const cutoff = now - this.windowMs;
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      this.attempts.delete(key);
    } else if (recent.length !== existing.length) {
      this.attempts.set(key, recent);
    }
    return recent;
  }

  isBlocked(key: string): boolean {
    return this.getRecent(key, Date.now()).length >= this.maxAttempts;
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const recent = this.getRecent(key, now);
    recent.push(now);
    this.attempts.set(key, recent);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  getRetryAfterSec(key: string): number {
    const now = Date.now();
    const recent = this.getRecent(key, now);
    if (recent.length < this.maxAttempts) return 0;
    const oldest = recent[0];
    if (oldest === undefined) return 0;
    const remainingMs = oldest + this.windowMs - now;
    return remainingMs > 0 ? Math.max(1, Math.ceil(remainingMs / 1000)) : 0;
  }
}
