import {
  AppException,
  RoleSchema,
  type DemoAccountInfo,
  type Role,
  type User,
} from '@webintentos/shared';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { AuditService } from './audit.js';
import type { ClockService } from './clock.js';

export const REFRESH_COOKIE_NAME = 'wi_refresh_token';

interface DbUserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface AccessTokenClaims {
  sub: string;
  email?: string;
  name: string;
  role: Role;
  type: 'access';
  iat: number;
  exp: number;
  jti: string;
}

export interface AuthIssueResult {
  accessToken: string;
  expiresInSec: number;
  user: User;
  demoMode: boolean;
  refreshToken: string;
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function hashPassword(password: string, fixedSaltHex?: string): string {
  const salt = fixedSaltHex ?? randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function signAccessToken(
  user: User,
  secret: string,
  nowEpochSec: number,
  ttlSec: number,
): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      type: 'access',
      iat: nowEpochSec,
      exp: nowEpochSec + ttlSec,
      jti: randomUUID(),
    } satisfies AccessTokenClaims),
  );
  const signingInput = `${header}.${payload}`;
  const sig = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  nowEpochSec: number,
): AccessTokenClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppException(401, 'UNAUTHORIZED', 'Malformed JWT access token');
  }
  const [encodedHeader, encodedPayload, encodedSig] = parts as [string, string, string];
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = createHmac('sha256', secret).update(signingInput).digest();
  const providedSig = Buffer.from(encodedSig, 'base64url');
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    throw new AppException(401, 'UNAUTHORIZED', 'Invalid JWT signature');
  }

  let parsedHeader: { alg?: unknown; typ?: unknown };
  let parsedPayload: Record<string, unknown>;
  try {
    parsedHeader = JSON.parse(fromBase64Url(encodedHeader)) as { alg?: unknown; typ?: unknown };
    parsedPayload = JSON.parse(fromBase64Url(encodedPayload)) as Record<string, unknown>;
  } catch {
    throw new AppException(401, 'UNAUTHORIZED', 'Invalid JWT encoding');
  }

  if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT') {
    throw new AppException(401, 'UNAUTHORIZED', 'Unsupported JWT header');
  }

  const roleCheck = RoleSchema.safeParse(parsedPayload.role);
  if (
    parsedPayload.type !== 'access' ||
    typeof parsedPayload.sub !== 'string' ||
    !parsedPayload.sub ||
    typeof parsedPayload.name !== 'string' ||
    typeof parsedPayload.exp !== 'number' ||
    typeof parsedPayload.iat !== 'number' ||
    typeof parsedPayload.jti !== 'string' ||
    !roleCheck.success
  ) {
    throw new AppException(401, 'UNAUTHORIZED', 'Invalid JWT claims');
  }

  if (parsedPayload.exp <= nowEpochSec) {
    throw new AppException(401, 'UNAUTHORIZED', 'Access token expired');
  }

  return {
    sub: parsedPayload.sub,
    email: typeof parsedPayload.email === 'string' ? parsedPayload.email : undefined,
    name: parsedPayload.name,
    role: roleCheck.data,
    type: 'access',
    iat: parsedPayload.iat,
    exp: parsedPayload.exp,
    jti: parsedPayload.jti,
  };
}

export function extractCookieValue(req: FastifyRequest, cookieName: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === cookieName) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

export function serializeRefreshCookie(
  rawToken: string,
  maxAgeSec: number,
  isProduction: boolean,
): string {
  const attrs = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/api',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isProduction) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export function serializeClearRefreshCookie(isProduction: boolean): string {
  return serializeRefreshCookie('', 0, isProduction);
}

function mapUser(row: Pick<DbUserRow, 'id' | 'email' | 'name' | 'role'>): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

export interface AuthService {
  getProviders(): { demoMode: boolean; demoAccounts: DemoAccountInfo[] };
  loginWithPassword(email: string, password: string): AuthIssueResult;
  loginAsDemoUser(userId: string): AuthIssueResult;
  switchDemoAccount(
    currentUser: User,
    targetUserId: string,
    currentRefreshToken: string | null,
  ): AuthIssueResult;
  refreshSession(rawRefreshToken: string): AuthIssueResult;
  logout(rawRefreshToken: string | null, currentUser: User | null): void;
}

export function createAuthService(
  db: Db,
  clock: ClockService,
  audit: AuditService,
  config: AppConfig,
): AuthService {
  const issueTokensForUser = (user: User): AuthIssueResult => {
    const nowIso = clock.now();
    const nowMs = Date.parse(nowIso);
    const nowEpochSec = Math.floor(nowMs / 1000);
    const accessToken = signAccessToken(
      user,
      config.jwtSecret,
      nowEpochSec,
      config.accessTokenTtlSec,
    );
    const rawRefreshToken = randomBytes(48).toString('base64url');
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(nowMs + config.refreshTokenTtlSec * 1000).toISOString();

    db.prepare(
      `INSERT INTO refresh_tokens(id, user_id, token_hash, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
    ).run(`rt_${randomUUID().replace(/-/g, '').slice(0, 12)}`, user.id, tokenHash, expiresAt, nowIso);

    return {
      accessToken,
      expiresInSec: config.accessTokenTtlSec,
      user,
      demoMode: config.demoMode,
      refreshToken: rawRefreshToken,
    };
  };

  return {
    getProviders() {
      if (!config.demoMode) {
        return { demoMode: false, demoAccounts: [] };
      }
      const rows = db
        .prepare('SELECT id, email, name, role FROM users ORDER BY role ASC, id ASC')
        .all() as Array<Pick<DbUserRow, 'id' | 'email' | 'name' | 'role'>>;
      return {
        demoMode: true,
        demoAccounts: rows.map((r) => ({
          id: r.id,
          email: r.email,
          name: r.name,
          role: r.role,
        })),
      };
    },

    loginWithPassword(email: string, password: string): AuthIssueResult {
      const normalizedEmail = email.trim().toLowerCase();
      const row = db
        .prepare('SELECT id, email, name, role, password_hash FROM users WHERE LOWER(email) = ?')
        .get(normalizedEmail) as DbUserRow | undefined;

      if (!row || !verifyPassword(password, row.password_hash)) {
        throw new AppException(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const user = mapUser(row);
      const issued = issueTokensForUser(user);
      audit.append({
        intentId: 'session',
        planVersion: 1,
        actor: user.id,
        role: user.role,
        type: 'auth_login',
        payload: { method: 'password', email: user.email },
      });
      return issued;
    },

    loginAsDemoUser(userId: string): AuthIssueResult {
      if (!config.demoMode) {
        throw new AppException(403, 'FORBIDDEN', 'Demo login is disabled when DEMO_MODE=false');
      }
      const row = db
        .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
        .get(userId) as Pick<DbUserRow, 'id' | 'email' | 'name' | 'role'> | undefined;
      if (!row) {
        throw new AppException(404, 'NOT_FOUND', `Demo user ${userId} not found`);
      }
      const user = mapUser(row);
      const issued = issueTokensForUser(user);
      audit.append({
        intentId: 'session',
        planVersion: 1,
        actor: user.id,
        role: user.role,
        type: 'auth_login',
        payload: { method: 'demo', userId: user.id },
      });
      return issued;
    },

    switchDemoAccount(
      currentUser: User,
      targetUserId: string,
      currentRefreshToken: string | null,
    ): AuthIssueResult {
      if (!config.demoMode) {
        throw new AppException(
          403,
          'FORBIDDEN',
          'Instant role switching is disabled in production; sign in with an authorized account',
        );
      }
      const row = db
        .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
        .get(targetUserId) as Pick<DbUserRow, 'id' | 'email' | 'name' | 'role'> | undefined;
      if (!row) {
        throw new AppException(404, 'NOT_FOUND', `User ${targetUserId} not found`);
      }
      const nextUser = mapUser(row);
      const nowIso = clock.now();
      if (currentRefreshToken) {
        db.prepare(
          'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE token_hash = ?',
        ).run(nowIso, hashRefreshToken(currentRefreshToken));
      }

      const issued = issueTokensForUser(nextUser);
      audit.append({
        intentId: 'session',
        planVersion: 1,
        actor: nextUser.id,
        role: nextUser.role,
        type: 'role_changed',
        payload: { fromRole: currentUser.role, toRole: nextUser.role },
      });
      return issued;
    },

    refreshSession(rawRefreshToken: string): AuthIssueResult {
      if (!rawRefreshToken) {
        throw new AppException(401, 'UNAUTHORIZED', 'Missing refresh token');
      }
      const nowIso = clock.now();
      const nowMs = Date.parse(nowIso);
      const tokenHash = hashRefreshToken(rawRefreshToken);

      type RotateOutcome =
        | { ok: true; issued: AuthIssueResult }
        | { ok: false; message: string };

      const outcome = db.transaction((): RotateOutcome => {
        const existing = db
          .prepare('SELECT id, user_id, token_hash, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ?')
          .get(tokenHash) as RefreshTokenRow | undefined;

        if (!existing) {
          return { ok: false, message: 'Invalid refresh token' };
        }

        if (existing.revoked_at !== null) {
          // Reuse detection: revoke all active refresh tokens for this user and commit before throwing
          db.prepare(
            'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?',
          ).run(nowIso, existing.user_id);
          return { ok: false, message: 'Refresh token has been revoked' };
        }

        if (Date.parse(existing.expires_at) <= nowMs) {
          db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, existing.id);
          return { ok: false, message: 'Refresh token expired' };
        }

        const userRow = db
          .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
          .get(existing.user_id) as Pick<DbUserRow, 'id' | 'email' | 'name' | 'role'> | undefined;
        if (!userRow) {
          return { ok: false, message: 'Account no longer exists' };
        }

        db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso, existing.id);
        return { ok: true, issued: issueTokensForUser(mapUser(userRow)) };
      })();

      if (!outcome.ok) {
        throw new AppException(401, 'UNAUTHORIZED', outcome.message);
      }
      return outcome.issued;
    },

    logout(rawRefreshToken: string | null, currentUser: User | null): void {
      const nowIso = clock.now();
      if (rawRefreshToken) {
        db.prepare(
          'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE token_hash = ?',
        ).run(nowIso, hashRefreshToken(rawRefreshToken));
      }
      if (currentUser) {
        audit.append({
          intentId: 'session',
          planVersion: 1,
          actor: currentUser.id,
          role: currentUser.role,
          type: 'auth_logout',
          payload: { userId: currentUser.id },
        });
      }
    },
  };
}
