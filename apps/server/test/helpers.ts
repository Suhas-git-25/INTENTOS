import type { ServerContext } from '../src/index.js';
import { signAccessToken } from '../src/services/auth.js';

export function authHeadersFor(
  ctx: ServerContext,
  userId: 'u_analyst' | 'u_admin',
  extra?: Record<string, string>,
): Record<string, string> {
  const user = ctx.db
    .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
    .get(userId) as { id: string; email: string; name: string; role: 'analyst' | 'admin' };
  const nowEpochSec = Math.floor(Date.parse(ctx.clock.now()) / 1000);
  const token = signAccessToken(user, ctx.config.jwtSecret, nowEpochSec, ctx.config.accessTokenTtlSec);
  return {
    authorization: `Bearer ${token}`,
    ...extra,
  };
}
