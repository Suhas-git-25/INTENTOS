import {
  ACTION_NAMES,
  AppException,
  ContinueIntentBodySchema,
  CreateIntentBodySchema,
  UiContextSchema,
} from '@webintentos/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import type { IntentService } from '../services/intents.js';
import { resolveRequestUser } from '../services/rbac.js';

const ReplanBodySchema = z
  .object({
    failedStepId: z.string().min(1),
    error: z.object({
      errorClass: z.string(),
      code: z.string(),
      message: z.string(),
    }),
    completed: z.array(
      z.object({
        id: z.string(),
        action: z.enum(ACTION_NAMES),
        resultSummary: z.string(),
      }),
    ),
    uiContext: UiContextSchema.default({
      view: 'transactions',
      filters: {},
      openTransactionId: null,
      recentSummaries: [],
    }),
  })
  .strict();

export function registerIntentRoutes(
  app: FastifyInstance,
  db: Db,
  intents: IntentService,
): void {
  app.post('/api/intents', async (req) => {
    const user = resolveRequestUser(db, req);
    const body = req.body as Record<string, unknown> | undefined;

    if (body && typeof body.intentId === 'string' && body.clarification !== undefined) {
      const parsedCont = ContinueIntentBodySchema.safeParse(body);
      if (!parsedCont.success) {
        throw new AppException(400, 'VALIDATION_ERROR', 'Invalid clarification continuation body', false, {
          issues: parsedCont.error.issues,
        });
      }
      return intents.continueIntent(
        user,
        parsedCont.data.intentId,
        parsedCont.data.clarification,
        parsedCont.data.uiContext,
        req.log,
      );
    }

    const parsedCreate = CreateIntentBodySchema.safeParse(body);
    if (!parsedCreate.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid intent request body', false, {
        issues: parsedCreate.error.issues,
      });
    }
    return intents.createIntent(
      user,
      parsedCreate.data.text,
      parsedCreate.data.uiContext,
      req.log,
    );
  });

  app.get('/api/intents/:id', async (req) => {
    const user = resolveRequestUser(db, req);
    const { id } = req.params as { id: string };
    return intents.getIntent(user, id);
  });

  app.post('/api/intents/:id/cancel', async (req) => {
    const user = resolveRequestUser(db, req);
    const { id } = req.params as { id: string };
    return intents.cancelIntent(user, id);
  });

  app.post('/api/intents/:id/replan', async (req) => {
    const user = resolveRequestUser(db, req);
    const { id } = req.params as { id: string };
    const parsed = ReplanBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppException(400, 'VALIDATION_ERROR', 'Invalid replan body', false, {
        issues: parsed.error.issues,
      });
    }
    return intents.replanIntent(user, id, parsed.data, req.log);
  });
}
