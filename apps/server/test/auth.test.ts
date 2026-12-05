import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/index.js';
import { signAccessToken } from '../src/services/auth.js';

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!raw) throw new Error('Missing Set-Cookie header');
  return raw.split(';')[0]!;
}

describe('JWT authentication, refresh token rotation, and RBAC isolation', () => {
  it('rejects unauthenticated requests and forged X-User-Id headers with 401', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const ctx = buildServer(cfg);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      const noAuth = await ctx.app.inject({ method: 'GET', url: '/api/me' });
      expect(noAuth.statusCode).toBe(401);

      const forgedHeader = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: { 'x-user-id': 'u_admin', 'idempotency-key': 'forged-1' },
      });
      expect(forgedHeader.statusCode).toBe(401);

      const badJwt = await ctx.app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { authorization: 'Bearer invalid.token.signature' },
      });
      expect(badJwt.statusCode).toBe(401);

      const expiredJwt = signAccessToken(
        { id: 'u_admin', email: 'admin@webintentos.dev', name: 'Ravi Verma', role: 'admin' },
        cfg.jwtSecret,
        Math.floor(Date.parse(ctx.clock.now()) / 1000) - 600,
        60,
      );
      const expRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { authorization: `Bearer ${expiredJwt}` },
      });
      expect(expRes.statusCode).toBe(401);
    } finally {
      await ctx.app.close();
    }
  });

  it('authenticates via password, rotates refresh tokens, detects reuse, and revokes on logout', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const ctx = buildServer(cfg);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      const badLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'analyst@webintentos.dev', password: 'wrong-password' },
      });
      expect(badLogin.statusCode).toBe(401);

      const loginRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'analyst@webintentos.dev', password: 'Analyst@123' },
      });
      expect(loginRes.statusCode).toBe(200);
      const loginJson = loginRes.json();
      expect(loginJson.user.role).toBe('analyst');
      expect(typeof loginJson.accessToken).toBe('string');

      const rawSetCookie = String(loginRes.headers['set-cookie']);
      expect(rawSetCookie).toContain('HttpOnly');
      expect(rawSetCookie).toContain('SameSite=Lax');
      const cookie1 = extractRefreshCookie(loginRes.headers['set-cookie']);

      // Analyst JWT can read/analyze but receives 403 on write_payment routes
      const txRead = await ctx.app.inject({
        method: 'GET',
        url: '/api/transactions?dateRange=today',
        headers: { authorization: `Bearer ${loginJson.accessToken}` },
      });
      expect(txRead.statusCode).toBe(200);

      const retryDenied = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: { authorization: `Bearer ${loginJson.accessToken}`, 'idempotency-key': 'k-rbac' },
      });
      expect(retryDenied.statusCode).toBe(403);

      // Refresh rotates cookie1 -> cookie2
      const refresh1 = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        headers: { cookie: cookie1 },
      });
      expect(refresh1.statusCode).toBe(200);
      const cookie2 = extractRefreshCookie(refresh1.headers['set-cookie']);
      expect(cookie2).not.toBe(cookie1);

      // Replaying revoked cookie1 trips reuse detection and revokes cookie2 too
      const replay = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        headers: { cookie: cookie1 },
      });
      expect(replay.statusCode).toBe(401);

      const afterReuse = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        headers: { cookie: cookie2 },
      });
      expect(afterReuse.statusCode).toBe(401);

      // Admin password login + logout revocation
      const adminLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'admin@webintentos.dev', password: 'Admin@123' },
      });
      expect(adminLogin.statusCode).toBe(200);
      const adminCookie = extractRefreshCookie(adminLogin.headers['set-cookie']);
      const adminToken = adminLogin.json().accessToken as string;

      const adminRetry = await ctx.app.inject({
        method: 'POST',
        url: '/api/transactions/T-2001/retry',
        headers: { authorization: `Bearer ${adminToken}`, 'idempotency-key': 'admin-retry-1' },
      });
      expect(adminRetry.statusCode).toBe(200);

      const logoutRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { authorization: `Bearer ${adminToken}`, cookie: adminCookie },
      });
      expect(logoutRes.statusCode).toBe(200);

      const refreshAfterLogout = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        headers: { cookie: adminCookie },
      });
      expect(refreshAfterLogout.statusCode).toBe(401);
    } finally {
      await ctx.app.close();
    }
  });

  it('disables demo login and instant role switch when DEMO_MODE=false', async () => {
    const cfg = loadConfig({
      DEMO_MODE: 'false',
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL: 'gemini-2.5-flash',
      DB_PATH: ':memory:',
    });
    const ctx = buildServer(cfg, null);
    try {
      seedDatabase(ctx.db, cfg.businessTz);
      ctx.clock.refreshAnchor();

      const providers = await ctx.app.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(providers.statusCode).toBe(200);
      expect(providers.json()).toEqual({ demoMode: false, demoAccounts: [] });

      const demoLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/demo-login',
        payload: { userId: 'u_admin' },
      });
      expect(demoLogin.statusCode).toBe(403);

      const analystLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'analyst@webintentos.dev', password: 'Analyst@123' },
      });
      expect(analystLogin.statusCode).toBe(200);
      const token = analystLogin.json().accessToken as string;

      const switchDenied = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/demo-switch',
        headers: { authorization: `Bearer ${token}` },
        payload: { userId: 'u_admin' },
      });
      expect(switchDenied.statusCode).toBe(403);
    } finally {
      await ctx.app.close();
    }
  });
});
