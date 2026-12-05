import {
  AppException,
  DemoLoginBodySchema,
  LoginBodySchema,
  type User,
} from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import {
  extractCookieValue,
  REFRESH_COOKIE_NAME,
  serializeClearRefreshCookie,
  serializeRefreshCookie,
  type AuthService,
} from '../services/auth.js';
import { resolveOptionalRequestUser, resolveRequestUser } from '../services/rbac.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  db: Db,
  auth: AuthService,
  config: AppConfig,
): void {
  app.get('/api/auth/providers', async () => auth.getProviders());

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Valid email and password are required', false, {
        issues: parsed.error.issues,
      });
    }
    const issued = auth.loginWithPassword(parsed.data.email, parsed.data.password);
    reply.header(
      'Set-Cookie',
      serializeRefreshCookie(issued.refreshToken, config.refreshTokenTtlSec, config.isProduction),
    );
    return {
      accessToken: issued.accessToken,
      expiresInSec: issued.expiresInSec,
      user: issued.user,
      demoMode: issued.demoMode,
    };
  });

  app.post('/api/auth/demo-login', async (req, reply) => {
    const parsed = DemoLoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid demo account selection', false, {
        issues: parsed.error.issues,
      });
    }
    const issued = auth.loginAsDemoUser(parsed.data.userId);
    reply.header(
      'Set-Cookie',
      serializeRefreshCookie(issued.refreshToken, config.refreshTokenTtlSec, config.isProduction),
    );
    return {
      accessToken: issued.accessToken,
      expiresInSec: issued.expiresInSec,
      user: issued.user,
      demoMode: issued.demoMode,
    };
  });

  app.post('/api/auth/demo-switch', async (req, reply) => {
    const currentUser = resolveRequestUser(db, req);
    const parsed = DemoLoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid target account', false, {
        issues: parsed.error.issues,
      });
    }
    const currentCookie = extractCookieValue(req, REFRESH_COOKIE_NAME);
    const issued = auth.switchDemoAccount(currentUser, parsed.data.userId, currentCookie);
    reply.header(
      'Set-Cookie',
      serializeRefreshCookie(issued.refreshToken, config.refreshTokenTtlSec, config.isProduction),
    );
    return {
      accessToken: issued.accessToken,
      expiresInSec: issued.expiresInSec,
      user: issued.user,
      demoMode: issued.demoMode,
    };
  });

  app.post('/api/auth/refresh', async (req, reply) => {
    const rawCookie = extractCookieValue(req, REFRESH_COOKIE_NAME);
    if (!rawCookie) {
      reply.header('Set-Cookie', serializeClearRefreshCookie(config.isProduction));
      throw new AppException(401, 'UNAUTHORIZED', 'Missing refresh session cookie');
    }
    try {
      const issued = auth.refreshSession(rawCookie);
      reply.header(
        'Set-Cookie',
        serializeRefreshCookie(issued.refreshToken, config.refreshTokenTtlSec, config.isProduction),
      );
      return {
        accessToken: issued.accessToken,
        expiresInSec: issued.expiresInSec,
        user: issued.user,
        demoMode: issued.demoMode,
      };
    } catch (err) {
      reply.header('Set-Cookie', serializeClearRefreshCookie(config.isProduction));
      throw err;
    }
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const rawCookie = extractCookieValue(req, REFRESH_COOKIE_NAME);
    const currentUser: User | null = resolveOptionalRequestUser(db, req);
    auth.logout(rawCookie, currentUser);
    reply.header('Set-Cookie', serializeClearRefreshCookie(config.isProduction));
    return { ok: true };
  });
}
