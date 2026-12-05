import { AnalyzeFailuresInputSchema, AppException } from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { requirePermission, resolveRequestUser } from '../services/rbac.js';
import { analyzeFailures } from '../services/rootCause.js';

export function registerAnalysisRoutes(app: FastifyInstance, db: Db): void {
  app.post('/api/analysis/failures', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'analyze');

    const parsed = AnalyzeFailuresInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid failure analysis body', false, {
        issues: parsed.error.issues,
      });
    }
    return analyzeFailures(db, parsed.data);
  });
}
