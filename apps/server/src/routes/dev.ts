import { AppException } from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { ChaosService } from '../services/chaos.js';
import { resolveRequestUser } from '../services/rbac.js';

const ChaosBodySchema = z
  .object({
    mode: z.enum(['none', 'gateway_timeout', 'verify_fail']),
  })
  .strict();

function assertDevEnabled(config: AppConfig): void {
  if (!config.enableDevEndpoints) {
    throw new AppException(403, 'FORBIDDEN', 'Dev endpoints are disabled (ENABLE_DEV_ENDPOINTS=false)');
  }
}

export function registerDevRoutes(
  app: FastifyInstance,
  db: Db,
  chaos: ChaosService,
  config: AppConfig,
): void {
  app.get('/api/dev/chaos', async (req) => {
    resolveRequestUser(db, req);
    assertDevEnabled(config);
    return { mode: chaos.getMode() };
  });

  app.post('/api/dev/chaos', async (req) => {
    resolveRequestUser(db, req);
    assertDevEnabled(config);
    const parsed = ChaosBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid chaos mode');
    }
    chaos.setMode(parsed.data.mode);
    return { mode: chaos.getMode() };
  });

  app.post('/api/dev/tamper/:seq', async (req) => {
    resolveRequestUser(db, req);
    assertDevEnabled(config);
    const seq = Number((req.params as { seq: string }).seq);
    if (!Number.isInteger(seq) || seq <= 0) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid audit seq number');
    }
    const existing = db.prepare('SELECT seq, payload_json FROM audit_events WHERE seq = ?').get(seq) as
      | { seq: number; payload_json: string }
      | undefined;
    if (!existing) {
      throw new AppException(404, 'NOT_FOUND', `Audit event seq=${seq} not found`);
    }
    const tampered = JSON.stringify({ tampered: true, original: existing.payload_json.slice(0, 40) });
    db.prepare('UPDATE audit_events SET payload_json = ? WHERE seq = ?').run(tampered, seq);
    return { ok: true, seq };
  });
}
