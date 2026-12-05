import { listRegistryMetadata } from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { resolveRequestUser } from '../services/rbac.js';

export function registerRegistryRoutes(app: FastifyInstance, db: Db): void {
  app.get('/api/registry', async (req) => {
    resolveRequestUser(db, req);
    return { actions: listRegistryMetadata() };
  });
}
