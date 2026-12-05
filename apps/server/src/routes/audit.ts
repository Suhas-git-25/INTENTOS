import { AppException, AuditEventCreateSchema } from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import type { AuditService } from '../services/audit.js';
import { requirePermission, resolveRequestUser } from '../services/rbac.js';

export function registerAuditRoutes(app: FastifyInstance, db: Db, audit: AuditService): void {
  app.post('/api/audit', async (req, reply) => {
    const user = resolveRequestUser(db, req);
    const parsed = AuditEventCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid audit event payload', false, {
        issues: parsed.error.issues,
      });
    }
    const event = audit.append({
      intentId: parsed.data.intentId,
      planVersion: parsed.data.planVersion,
      actor: user.id,
      role: user.role,
      type: parsed.data.type,
      payload: parsed.data.payload,
    });
    return reply.status(201).send({ event });
  });

  app.get('/api/audit', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { intentId } = req.query as { intentId?: string };
    const events = audit.list(intentId && intentId.trim().length > 0 ? intentId.trim() : undefined);
    return { events };
  });

  app.get('/api/audit/verify', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    return audit.verifyChain();
  });

  app.get('/api/audit/export', async (req, reply) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { intentId } = req.query as { intentId?: string };
    const cleanIntentId = intentId && intentId.trim().length > 0 ? intentId.trim() : undefined;
    const events = audit.list(cleanIntentId);
    const verify = audit.verifyChain();
    const filename = cleanIntentId ? `audit-${cleanIntentId}.json` : 'audit-log.json';
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(JSON.stringify({ verify, events }, null, 2));
  });
}
