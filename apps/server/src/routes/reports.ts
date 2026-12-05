import { AppException, ReportInputSchema } from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { ClockService } from '../services/clock.js';
import { requirePermission, resolveRequestUser } from '../services/rbac.js';
import { formatReportExport, generateReport, getReportById } from '../services/reports.js';

export function registerReportRoutes(
  app: FastifyInstance,
  db: Db,
  clock: ClockService,
  config: AppConfig,
): void {
  app.post('/api/reports', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'analyze');

    const parsed = ReportInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid report request body', false, {
        issues: parsed.error.issues,
      });
    }

    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string' && idemHeader.trim().length > 0
        ? `report:${idemHeader.trim()}`
        : undefined;

    return generateReport(db, clock, config, user, parsed.data, idempotencyKey);
  });

  app.get('/api/reports/:id', async (req) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'read');
    const { id } = req.params as { id: string };
    return getReportById(db, id);
  });

  app.get('/api/reports/:id/export', async (req, reply) => {
    const user = resolveRequestUser(db, req);
    requirePermission(user, 'export');
    const { id } = req.params as { id: string };
    const { format } = req.query as { format?: string };
    if (format !== 'csv' && format !== 'json') {
      throw new AppException(400, 'VALIDATION_ERROR', "Query parameter format must be 'csv' or 'json'");
    }
    const report = getReportById(db, id);
    const exported = formatReportExport(report, format);
    return reply
      .header('Content-Type', exported.contentType)
      .header('Content-Disposition', `attachment; filename="${exported.filename}"`)
      .send(exported.body);
  });
}
