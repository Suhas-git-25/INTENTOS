import { AppException, ROLE_PERMISSIONS, type Permission, type User } from '@webintentos/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import { verifyAccessToken } from './auth.js';
import type { ClockService } from './clock.js';

interface AuthDeps {
  config: AppConfig;
  clock: ClockService;
}

const serverAuthDeps = new WeakMap<FastifyInstance, AuthDeps>();

export function registerAuthContext(
  app: FastifyInstance,
  config: AppConfig,
  clock: ClockService,
): void {
  serverAuthDeps.set(app, { config, clock });
}

export function resolveRequestUser(db: Db, req: FastifyRequest): User {
  const deps = serverAuthDeps.get(req.server);
  if (!deps) {
    throw new AppException(500, 'INTERNAL_ERROR', 'Auth context is not registered on server');
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    throw new AppException(401, 'UNAUTHORIZED', 'Authentication required (missing Bearer token)');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppException(401, 'UNAUTHORIZED', 'Authentication required (empty Bearer token)');
  }

  const nowEpochSec = Math.floor(Date.parse(deps.clock.now()) / 1000);
  const claims = verifyAccessToken(token, deps.config.jwtSecret, nowEpochSec);

  const row = db
    .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
    .get(claims.sub) as User | undefined;

  if (!row) {
    throw new AppException(401, 'UNAUTHORIZED', `Authenticated user ${claims.sub} not found`);
  }
  if (row.role !== claims.role) {
    throw new AppException(401, 'UNAUTHORIZED', 'Session role is stale; please refresh your session');
  }
  return row;
}

export function resolveOptionalRequestUser(db: Db, req: FastifyRequest): User | null {
  try {
    return resolveRequestUser(db, req);
  } catch {
    return null;
  }
}

export function hasPermission(role: User['role'], permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function requirePermission(user: User, permission: Permission): void {
  if (!hasPermission(user.role, permission)) {
    throw new AppException(
      403,
      'FORBIDDEN',
      `Role '${user.role}' lacks permission '${permission}'`,
      false,
      { role: user.role, requiredPermission: permission },
    );
  }
}
