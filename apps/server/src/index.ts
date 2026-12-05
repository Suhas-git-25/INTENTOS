import { AppException, createAppError } from '@webintentos/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from './config.js';
import { openDatabase, type Db } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { GeminiLlmProvider } from './llm/gemini.js';
import type { LlmProvider } from './llm/provider.js';
import { registerAnalysisRoutes } from './routes/analysis.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDevRoutes } from './routes/dev.js';
import { registerIntentRoutes } from './routes/intent.js';
import { registerMeRoutes } from './routes/me.js';
import { registerRegistryRoutes } from './routes/registry.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerSpaStatic } from './routes/static.js';
import { registerTransactionRoutes } from './routes/transactions.js';
import { createAuditService, type AuditService } from './services/audit.js';
import { createAuthService, type AuthService } from './services/auth.js';
import { createChaosService, type ChaosService } from './services/chaos.js';
import { createClockService, type ClockService } from './services/clock.js';
import { createIntentService, type IntentService } from './services/intents.js';
import { registerAuthContext } from './services/rbac.js';

export interface ServerContext {
  app: FastifyInstance;
  db: Db;
  config: AppConfig;
  clock: ClockService;
  audit: AuditService;
  auth: AuthService;
  chaos: ChaosService;
  intents: IntentService;
}

export function buildServer(
  config: AppConfig = loadConfig(),
  llmOverride?: LlmProvider | null,
): ServerContext {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
    },
  });
  const db = openDatabase(config.dbPath);
  const clock = createClockService(db, config.businessTz);
  const audit = createAuditService(db, clock);
  const auth = createAuthService(db, clock, audit, config);
  const chaos = createChaosService(config.chaosDefault);
  registerAuthContext(app, config, clock);
  const llm =
    llmOverride !== undefined
      ? llmOverride
      : config.geminiApiKey && config.geminiModel && config.geminiModel !== '<your-gemini-model>'
        ? new GeminiLlmProvider(config.geminiApiKey, config.geminiModel)
        : null;
  const intents = createIntentService(db, clock, audit, config, llm);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppException) {
      return reply.status(err.statusCode).send(err.appError);
    }
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    reqLogError(app, err);
    return reply
      .status(statusCode)
      .send(createAppError(statusCode >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR', message, statusCode >= 500));
  });

  app.get('/api/health', async () => ({
    ok: true,
    now: clock.now(),
    businessTz: config.businessTz,
    demoMode: config.demoMode,
  }));

  registerAuthRoutes(app, db, auth, config);
  registerMeRoutes(app, db, audit);
  registerRegistryRoutes(app, db);
  registerTransactionRoutes(app, db, clock, config, chaos);
  registerAnalysisRoutes(app, db);
  registerReportRoutes(app, db, clock, config);
  registerIntentRoutes(app, db, intents);
  registerAuditRoutes(app, db, audit);
  registerDevRoutes(app, db, chaos, config);
  registerSpaStatic(app, config);

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, db, config, clock, audit, auth, chaos, intents };
}

function reqLogError(app: FastifyInstance, err: unknown): void {
  app.log.error({ err }, 'Unhandled request error');
}

const isEntry =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isEntry && process.argv[1]?.includes('index')) {
  const config = loadConfig();
  const { app, db, clock } = buildServer(config);
  const userCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
  const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
  if (userCount === 0 || txnCount === 0) {
    const seeded = seedDatabase(db, config.businessTz);
    clock.refreshAnchor();
    app.log.info(seeded, 'Auto-seeded empty database on startup');
  }
  app
    .listen({ port: config.port, host: config.host })
    .then(() => {
      app.log.info(`Server listening on http://${config.host}:${config.port}`);
    })
    .catch((err) => {
      app.log.error(err);
      process.exit(1);
    });
}
