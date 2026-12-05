import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppException } from '@webintentos/shared';
import type { Db } from '../db/client.js';
import type { AuditService } from '../services/audit.js';
import { resolveRequestUser } from '../services/rbac.js';

const RoleAuditBodySchema = z
  .object({
    fromRole: z.enum(['analyst', 'admin']),
    toRole: z.enum(['analyst', 'admin']),
  })
  .strict();

export function registerMeRoutes(app: FastifyInstance, db: Db, audit: AuditService): void {
  app.get('/api/me', async (req) => {
    const user = resolveRequestUser(db, req);
    return { user };
  });

  app.post('/api/me/role-audit', async (req) => {
    const user = resolveRequestUser(db, req);
    const parsed = RoleAuditBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid role audit payload', false, {
        issues: parsed.error.issues,
      });
    }
    const event = audit.append({
      intentId: 'session',
      planVersion: 1,
      actor: user.id,
      role: user.role,
      type: 'role_changed',
      payload: parsed.data,
    });
    return { event };
  });
}
