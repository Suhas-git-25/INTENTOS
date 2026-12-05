import {
  AppException,
  formatInBusinessTz,
  type ClarificationAnswer,
  type IntentResponse,
  type PlannerOutput,
  type ReplanRequestBody,
  type ServerQuestion,
  type UiContext,
  type User,
} from '@webintentos/shared';
import type { FastifyBaseLogger } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { LlmProvider } from '../llm/provider.js';
import { lookupCandidates, type CandidateRecord } from '../planner/candidates.js';
import {
  buildCacheKeyForIntent,
  buildInitialSystemAndTurns,
  runPlannerWithRepair,
} from '../planner/planner.js';
import {
  buildClarificationTurns,
  buildReplanTurns,
  buildSystemPrompt,
} from '../planner/prompts.js';
import type { AuditService } from './audit.js';
import type { ClockService } from './clock.js';

interface IntentRow {
  id: string;
  user_id: string;
  original_text: string;
  summary: string;
  status: 'planning' | 'awaiting_clarification' | 'ready' | 'denied' | 'unsupported' | 'cancelled' | 'expired';
  origin: 'plan' | 'replan';
  plan_version: number;
  round: number;
  question_json: string | null;
  candidates_json: string | null;
  completed_steps_json: string | null;
  failure_context_json: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredQuestionEnvelope {
  question: ServerQuestion;
  assistantRawJson: string;
}

function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(rupees)}`;
}

function buildServerQuestion(
  candidates: CandidateRecord[],
  modelQuestion: NonNullable<PlannerOutput['question']>,
  round: number,
  nowIso: string,
  ttlMs: number,
): ServerQuestion {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const matched = modelQuestion.options
    .map((opt) => byId.get(opt.value))
    .filter((c): c is CandidateRecord => c !== undefined);

  const chosenCandidates = matched.length > 0 ? matched.slice(0, 4) : candidates.slice(0, 4);
  const options = chosenCandidates.map((c) => ({
    value: c.id,
    label: `${c.id} · ${formatRupees(c.amountPaise)} · ${c.timeIst}`,
  }));

  const expiresAt = new Date(Date.parse(nowIso) + ttlMs).toISOString();
  return {
    id: `q_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    text: modelQuestion.text,
    options,
    round,
    expiresAt,
  };
}

function addMsIso(isoUtc: string, ms: number): string {
  return new Date(Date.parse(isoUtc) + ms).toISOString();
}

function offsetPlanStepIds(
  plan: NonNullable<IntentResponse['plan']>,
  highestCompletedNum: number,
): NonNullable<IntentResponse['plan']> {
  if (highestCompletedNum <= 0 || plan.steps.length === 0) return plan;
  const idMap = new Map<string, string>();
  plan.steps.forEach((step, idx) => {
    idMap.set(step.id, `s${highestCompletedNum + idx + 1}`);
  });
  const rewriteVal = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(rewriteVal);
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.$ref === 'string') {
        const m = obj.$ref.match(/^steps\.(s\d+)\.result(.*)$/);
        if (m && idMap.has(m[1]!)) {
          return { $ref: `steps.${idMap.get(m[1]!)!}.result${m[2]}` };
        }
      }
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        next[k] = rewriteVal(v);
      }
      return next;
    }
    return val;
  };
  return {
    ...plan,
    steps: plan.steps.map((s) => ({
      ...s,
      id: idMap.get(s.id) ?? s.id,
      args: rewriteVal(s.args) as Record<string, unknown>,
      dependsOn: s.dependsOn.map((d) => idMap.get(d) ?? d),
    })),
  };
}

export interface IntentService {
  createIntent(user: User, text: string, uiContext: UiContext, logger?: FastifyBaseLogger): Promise<IntentResponse>;
  continueIntent(
    user: User,
    intentId: string,
    clarification: ClarificationAnswer,
    uiContext: UiContext,
    logger?: FastifyBaseLogger,
  ): Promise<IntentResponse>;
  getIntent(user: User, intentId: string): IntentResponse;
  cancelIntent(user: User, intentId: string, reason?: string): { intentId: string; status: 'cancelled' };
  replanIntent(
    user: User,
    intentId: string,
    body: ReplanRequestBody,
    logger?: FastifyBaseLogger,
  ): Promise<IntentResponse>;
}

export function createIntentService(
  db: Db,
  clock: ClockService,
  audit: AuditService,
  config: AppConfig,
  llm: LlmProvider | null,
): IntentService {
  const expireIfNeeded = (row: IntentRow, user: User): boolean => {
    if (
      row.status === 'awaiting_clarification' &&
      row.expires_at &&
      clock.now() > row.expires_at
    ) {
      const nowIso = clock.now();
      const info = db
        .prepare(
          "UPDATE intents SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'awaiting_clarification'",
        )
        .run(nowIso, row.id);
      if (info.changes > 0) {
        audit.append({
          intentId: row.id,
          planVersion: row.plan_version,
          actor: user.id,
          role: user.role,
          type: 'intent_expired',
          payload: { expiresAt: row.expires_at },
        });
      }
      return true;
    }
    return false;
  };

  return {
    async createIntent(user, text, uiContext, logger) {
      const nowIso = clock.now();
      const intentId = `int_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

      // Supersede any existing awaiting_clarification intent for this user
      const pendingRows = db
        .prepare("SELECT * FROM intents WHERE user_id = ? AND status = 'awaiting_clarification'")
        .all(user.id) as IntentRow[];

      for (const old of pendingRows) {
        const res = db
          .prepare(
            "UPDATE intents SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'awaiting_clarification'",
          )
          .run(nowIso, old.id);
        if (res.changes > 0) {
          audit.append({
            intentId: old.id,
            planVersion: old.plan_version,
            actor: user.id,
            role: user.role,
            type: 'intent_cancelled',
            payload: { reason: 'superseded', supersededBy: intentId },
          });
        }
      }

      db.prepare(
        `INSERT INTO intents(id, user_id, original_text, summary, status, origin, plan_version, round, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'planning', 'plan', 1, 0, ?, ?)`,
      ).run(intentId, user.id, text, text.slice(0, 200), nowIso, nowIso);

      audit.append({
        intentId,
        planVersion: 1,
        actor: user.id,
        role: user.role,
        type: 'intent',
        payload: { text, uiContext },
      });

      const candidates = lookupCandidates(db, clock, config.businessTz, text);
      const { systemPrompt, turns } = buildInitialSystemAndTurns({
        role: user.role,
        todayBusinessTz: clock.todayYmd(config.businessTz),
        businessTz: config.businessTz,
        uiContext,
        candidates,
        rawText: text,
      });

      const cacheKey = buildCacheKeyForIntent(text, user.role);
      const planned = await runPlannerWithRepair({
        llm,
        systemPrompt,
        turns,
        cacheKey,
        config,
        db,
        clock,
        role: user.role,
        uiContext,
        candidates,
        originalText: text,
        logger,
        intentId,
      });

      const updatedAt = clock.now();
      const { outcome, rawOutput } = planned;

      if (outcome.kind === 'needs_clarification') {
        const question = buildServerQuestion(
          candidates,
          outcome.question,
          1,
          updatedAt,
          config.clarifyTtlMs,
        );
        const envelope: StoredQuestionEnvelope = {
          question,
          assistantRawJson: JSON.stringify(rawOutput),
        };
        db.prepare(
          `UPDATE intents
           SET status = 'awaiting_clarification', summary = ?, round = 1,
               question_json = ?, candidates_json = ?, expires_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          outcome.summary,
          JSON.stringify(envelope),
          JSON.stringify(candidates.map((c) => c.id)),
          question.expiresAt,
          updatedAt,
          intentId,
        );

        audit.append({
          intentId,
          planVersion: 1,
          actor: user.id,
          role: user.role,
          type: 'clarification_requested',
          payload: {
            questionId: question.id,
            round: 1,
            text: question.text,
            options: question.options.map((o) => o.value),
          },
        });

        return {
          intentId,
          planVersion: 1,
          status: 'needs_clarification',
          summary: outcome.summary,
          question,
        };
      }

      db.prepare('UPDATE intents SET status = ?, summary = ?, updated_at = ? WHERE id = ?').run(
        outcome.kind,
        outcome.summary,
        updatedAt,
        intentId,
      );

      audit.append({
        intentId,
        planVersion: 1,
        actor: user.id,
        role: user.role,
        type: 'plan',
        payload: {
          summary: outcome.summary,
          cacheHit: planned.cacheHit,
          latencyMs: planned.latencyMs,
          steps: outcome.kind === 'ready' ? outcome.plan.steps : [],
        },
      });
      audit.append({
        intentId,
        planVersion: 1,
        actor: user.id,
        role: user.role,
        type: 'validation',
        payload: {
          status: outcome.kind,
          deniedCount: outcome.kind === 'denied' ? outcome.denied.length : 0,
        },
      });

      if (outcome.kind === 'ready') {
        return {
          intentId,
          planVersion: 1,
          status: 'ready',
          summary: outcome.summary,
          plan: outcome.plan,
        };
      }
      if (outcome.kind === 'denied') {
        return {
          intentId,
          planVersion: 1,
          status: 'denied',
          summary: outcome.summary,
          denied: outcome.denied,
          alternative: outcome.alternative,
        };
      }
      return {
        intentId,
        planVersion: 1,
        status: 'unsupported',
        summary: outcome.summary,
        unsupportedReason: outcome.unsupportedReason,
      };
    },

    async continueIntent(user, intentId, clarification, uiContext, logger) {
      const row = db
        .prepare('SELECT * FROM intents WHERE id = ?')
        .get(intentId) as IntentRow | undefined;

      if (!row || row.user_id !== user.id) {
        throw new AppException(404, 'NOT_FOUND', `Intent ${intentId} not found`);
      }

      if (expireIfNeeded(row, user) || row.status === 'expired') {
        throw new AppException(410, 'INTENT_EXPIRED', 'Clarification question has expired');
      }

      if (row.status !== 'awaiting_clarification') {
        throw new AppException(
          409,
          'INTENT_NOT_AWAITING_CLARIFICATION',
          `Intent ${intentId} is '${row.status}', not awaiting clarification`,
        );
      }

      const envelope = JSON.parse(row.question_json ?? '{}') as StoredQuestionEnvelope;
      if (!envelope.question || clarification.questionId !== envelope.question.id) {
        throw new AppException(
          409,
          'STALE_QUESTION',
          'Clarification questionId does not match the active question',
        );
      }

      let chosenOptionLabel: string | undefined;
      if (clarification.kind === 'option') {
        const opt = envelope.question.options.find((o) => o.value === clarification.value);
        if (!opt) {
          throw new AppException(
            422,
            'VALIDATION_ERROR',
            `Selected option '${clarification.value}' is not in stored options`,
          );
        }
        chosenOptionLabel = opt.label;
      } else {
        const trimmed = clarification.value.trim();
        if (trimmed.length === 0 || trimmed.length > 200) {
          throw new AppException(422, 'VALIDATION_ERROR', 'Free-text clarification must be 1..200 chars');
        }
      }

      const claimNow = clock.now();
      const claimed = db
        .prepare(
          "UPDATE intents SET status = 'planning', updated_at = ? WHERE id = ? AND status = 'awaiting_clarification'",
        )
        .run(claimNow, intentId);
      if (claimed.changes === 0) {
        throw new AppException(
          409,
          'INTENT_NOT_AWAITING_CLARIFICATION',
          `Intent ${intentId} is no longer awaiting clarification`,
        );
      }

      audit.append({
        intentId,
        planVersion: row.plan_version,
        actor: user.id,
        role: user.role,
        type: 'clarification_answered',
        payload: clarification,
      });

      const storedCandidateIds = row.candidates_json
        ? (JSON.parse(row.candidates_json) as string[])
        : [];
      const liveCandidates = lookupCandidates(
        db,
        clock,
        config.businessTz,
        row.original_text,
        storedCandidateIds,
      );

      const systemPrompt = buildSystemPrompt({
        role: user.role,
        todayBusinessTz: clock.todayYmd(config.businessTz),
        businessTz: config.businessTz,
        uiContext,
        candidates: liveCandidates,
        recentSummaries: uiContext.recentSummaries ?? [],
      });

      const turns = buildClarificationTurns({
        originalText: row.original_text,
        assistantQuestionOutputJson: envelope.assistantRawJson,
        answerPayload: {
          questionId: clarification.questionId,
          kind: clarification.kind,
          value: clarification.value,
          label: chosenOptionLabel,
        },
      });

      const cacheKey = buildCacheKeyForIntent(row.original_text, user.role, clarification.value);
      const nextVersion = row.plan_version + 1;

      let planned;
      try {
        planned = await runPlannerWithRepair({
          llm,
          systemPrompt,
          turns,
          cacheKey,
          config,
          db,
          clock,
          role: user.role,
          uiContext,
          candidates: liveCandidates,
          originalText: row.original_text,
          chosenOptionValue:
            clarification.kind === 'option' ? clarification.value : undefined,
          clarificationAnswer: clarification.value,
          isClarificationPhase: true,
          logger,
          intentId,
        });
      } catch (err) {
        if (err instanceof AppException && err.appError.code === 'PLANNER_TIMEOUT') {
          if (row.round >= 2) {
            db.prepare(
              "UPDATE intents SET status = 'unsupported', plan_version = ?, updated_at = ? WHERE id = ?",
            ).run(nextVersion, clock.now(), intentId);
            return {
              intentId,
              planVersion: nextVersion,
              status: 'unsupported',
              summary: row.summary,
              unsupportedReason: 'clarification_limit',
            };
          }
          const nextRound = row.round + 1;
          const reaskNow = clock.now();
          const reaskQ: ServerQuestion = {
            ...envelope.question,
            id: `q_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
            round: nextRound,
            expiresAt: addMsIso(reaskNow, config.clarifyTtlMs),
          };
          db.prepare(
            `UPDATE intents SET status = 'awaiting_clarification', round = ?, question_json = ?, expires_at = ?, updated_at = ? WHERE id = ?`,
          ).run(
            nextRound,
            JSON.stringify({ question: reaskQ, assistantRawJson: envelope.assistantRawJson }),
            reaskQ.expiresAt,
            reaskNow,
            intentId,
          );
          audit.append({
            intentId,
            planVersion: row.plan_version,
            actor: user.id,
            role: user.role,
            type: 'clarification_requested',
            payload: { questionId: reaskQ.id, round: nextRound, reason: 'planner_timeout' },
          });
          return {
            intentId,
            planVersion: row.plan_version,
            status: 'needs_clarification',
            summary: row.summary,
            question: reaskQ,
          };
        }
        throw err;
      }

      const nowAfter = clock.now();
      const { outcome, rawOutput } = planned;

      if (outcome.kind === 'needs_clarification') {
        if (row.round >= 2) {
          db.prepare(
            "UPDATE intents SET status = 'unsupported', plan_version = ?, updated_at = ? WHERE id = ?",
          ).run(nextVersion, nowAfter, intentId);
          audit.append({
            intentId,
            planVersion: nextVersion,
            actor: user.id,
            role: user.role,
            type: 'validation',
            payload: { status: 'unsupported', reason: 'clarification_limit' },
          });
          return {
            intentId,
            planVersion: nextVersion,
            status: 'unsupported',
            summary: outcome.summary,
            unsupportedReason: 'clarification_limit',
          };
        }

        const nextRound = row.round + 1;
        const nextQuestion = buildServerQuestion(
          liveCandidates,
          outcome.question,
          nextRound,
          nowAfter,
          config.clarifyTtlMs,
        );
        const nextEnv: StoredQuestionEnvelope = {
          question: nextQuestion,
          assistantRawJson: JSON.stringify(rawOutput),
        };
        db.prepare(
          `UPDATE intents
           SET status = 'awaiting_clarification', round = ?, question_json = ?, expires_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextRound, JSON.stringify(nextEnv), nextQuestion.expiresAt, nowAfter, intentId);

        audit.append({
          intentId,
          planVersion: row.plan_version,
          actor: user.id,
          role: user.role,
          type: 'clarification_requested',
          payload: {
            questionId: nextQuestion.id,
            round: nextRound,
            text: nextQuestion.text,
          },
        });
        return {
          intentId,
          planVersion: row.plan_version,
          status: 'needs_clarification',
          summary: outcome.summary,
          question: nextQuestion,
        };
      }

      let finalOutcome = outcome;
      if (row.origin === 'replan' && finalOutcome.kind === 'ready' && row.completed_steps_json) {
        const completed = JSON.parse(row.completed_steps_json) as Array<{ id: string }>;
        const maxNum = completed.reduce((max, s) => {
          const n = Number(s.id.replace(/^s/, ''));
          return Number.isFinite(n) ? Math.max(max, n) : max;
        }, 0);
        finalOutcome = {
          ...finalOutcome,
          plan: offsetPlanStepIds(finalOutcome.plan, maxNum),
        };
      }

      db.prepare(
        'UPDATE intents SET status = ?, summary = ?, plan_version = ?, updated_at = ? WHERE id = ?',
      ).run(finalOutcome.kind, finalOutcome.summary, nextVersion, nowAfter, intentId);

      audit.append({
        intentId,
        planVersion: nextVersion,
        actor: user.id,
        role: user.role,
        type: 'plan',
        payload: {
          summary: finalOutcome.summary,
          cacheHit: planned.cacheHit,
          steps: finalOutcome.kind === 'ready' ? finalOutcome.plan.steps : [],
        },
      });
      audit.append({
        intentId,
        planVersion: nextVersion,
        actor: user.id,
        role: user.role,
        type: 'validation',
        payload: {
          status: finalOutcome.kind,
          deniedCount: finalOutcome.kind === 'denied' ? finalOutcome.denied.length : 0,
        },
      });

      if (finalOutcome.kind === 'ready') {
        return {
          intentId,
          planVersion: nextVersion,
          status: 'ready',
          summary: finalOutcome.summary,
          plan: finalOutcome.plan,
        };
      }
      if (finalOutcome.kind === 'denied') {
        return {
          intentId,
          planVersion: nextVersion,
          status: 'denied',
          summary: finalOutcome.summary,
          denied: finalOutcome.denied,
          alternative: finalOutcome.alternative,
        };
      }
      return {
        intentId,
        planVersion: nextVersion,
        status: 'unsupported',
        summary: finalOutcome.summary,
        unsupportedReason: finalOutcome.unsupportedReason,
      };
    },

    getIntent(user, intentId) {
      const row = db
        .prepare('SELECT * FROM intents WHERE id = ?')
        .get(intentId) as IntentRow | undefined;

      if (!row || row.user_id !== user.id) {
        throw new AppException(404, 'NOT_FOUND', `Intent ${intentId} not found`);
      }

      const expiredNow = expireIfNeeded(row, user);
      const effectiveStatus = expiredNow ? 'expired' : row.status;
      let question: ServerQuestion | undefined;
      if (effectiveStatus === 'awaiting_clarification' && row.question_json) {
        question = (JSON.parse(row.question_json) as StoredQuestionEnvelope).question;
      }

      const apiStatus: IntentResponse['status'] =
        effectiveStatus === 'awaiting_clarification'
          ? 'needs_clarification'
          : effectiveStatus === 'planning'
            ? 'unsupported'
            : effectiveStatus;

      return {
        intentId: row.id,
        planVersion: row.plan_version,
        status: apiStatus,
        summary: row.summary,
        question,
      };
    },

    cancelIntent(user, intentId, reason = 'user_cancelled') {
      const row = db
        .prepare('SELECT * FROM intents WHERE id = ?')
        .get(intentId) as IntentRow | undefined;

      if (!row || row.user_id !== user.id) {
        throw new AppException(404, 'NOT_FOUND', `Intent ${intentId} not found`);
      }

      const nowIso = clock.now();
      db.prepare("UPDATE intents SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
        nowIso,
        intentId,
      );

      audit.append({
        intentId,
        planVersion: row.plan_version,
        actor: user.id,
        role: user.role,
        type: 'intent_cancelled',
        payload: { reason },
      });

      return { intentId, status: 'cancelled' };
    },

    async replanIntent(user, intentId, body, logger) {
      const row = db
        .prepare('SELECT * FROM intents WHERE id = ?')
        .get(intentId) as IntentRow | undefined;

      if (!row || row.user_id !== user.id) {
        throw new AppException(404, 'NOT_FOUND', `Intent ${intentId} not found`);
      }

      const candidates = lookupCandidates(db, clock, config.businessTz, row.original_text);
      const systemPrompt = buildSystemPrompt({
        role: user.role,
        todayBusinessTz: clock.todayYmd(config.businessTz),
        businessTz: config.businessTz,
        uiContext: body.uiContext,
        candidates,
        recentSummaries: body.uiContext.recentSummaries ?? [],
      });

      const maxCompletedNum = body.completed.reduce((max, s) => {
        const n = Number(s.id.replace(/^s/, ''));
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0);
      const failedStepNum = Number(body.failedStepId.replace(/^s/, ''));
      const highestUsedStepNum = Math.max(
        maxCompletedNum,
        Number.isFinite(failedStepNum) ? failedStepNum : 0,
      );

      const turns = buildReplanTurns({
        summary: row.summary,
        completed: body.completed,
        failedStep: { id: body.failedStepId, action: 'unknown', args: {} },
        errorClass: body.error.errorClass,
        errorMessage: body.error.message,
        stateDigest: JSON.stringify({
          view: body.uiContext.view,
          filters: body.uiContext.filters,
          openTransactionId: body.uiContext.openTransactionId,
          now: formatInBusinessTz(clock.now(), { tz: config.businessTz }),
        }),
      });

      const nextVersion = row.plan_version + 1;
      const planned = await runPlannerWithRepair({
        llm,
        systemPrompt,
        turns,
        cacheKey: `replan:${intentId}:${nextVersion}`,
        config,
        db,
        clock,
        role: user.role,
        uiContext: body.uiContext,
        candidates,
        originalText: row.original_text,
        logger,
        intentId,
      });

      const nowIso = clock.now();
      const { outcome, rawOutput } = planned;

      if (outcome.kind === 'needs_clarification') {
        const question = buildServerQuestion(
          candidates,
          outcome.question,
          1,
          nowIso,
          config.clarifyTtlMs,
        );
        const envelope: StoredQuestionEnvelope = {
          question,
          assistantRawJson: JSON.stringify(rawOutput),
        };
        db.prepare(
          `UPDATE intents
           SET status = 'awaiting_clarification', origin = 'replan', plan_version = ?, round = 1,
               question_json = ?, candidates_json = ?, completed_steps_json = ?, failure_context_json = ?,
               expires_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          nextVersion,
          JSON.stringify(envelope),
          JSON.stringify(candidates.map((c) => c.id)),
          JSON.stringify([
            ...body.completed,
            { id: body.failedStepId, action: 'failed', resultSummary: body.error.message },
          ]),
          JSON.stringify(body.error),
          question.expiresAt,
          nowIso,
          intentId,
        );
        audit.append({
          intentId,
          planVersion: nextVersion,
          actor: user.id,
          role: user.role,
          type: 'clarification_requested',
          payload: { questionId: question.id, origin: 'replan', round: 1 },
        });
        return {
          intentId,
          planVersion: nextVersion,
          status: 'needs_clarification',
          summary: outcome.summary,
          question,
        };
      }

      const adjustedPlan =
        outcome.kind === 'ready' ? offsetPlanStepIds(outcome.plan, highestUsedStepNum) : undefined;

      db.prepare(
        `UPDATE intents
         SET status = ?, origin = 'replan', plan_version = ?, completed_steps_json = ?, failure_context_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        outcome.kind,
        nextVersion,
        JSON.stringify(body.completed),
        JSON.stringify(body.error),
        nowIso,
        intentId,
      );

      audit.append({
        intentId,
        planVersion: nextVersion,
        actor: user.id,
        role: user.role,
        type: 'recovery',
        payload: {
          failedStepId: body.failedStepId,
          error: body.error,
          newPlanStatus: outcome.kind,
          steps: adjustedPlan?.steps ?? [],
        },
      });

      if (outcome.kind === 'ready' && adjustedPlan) {
        return {
          intentId,
          planVersion: nextVersion,
          status: 'ready',
          summary: outcome.summary,
          plan: adjustedPlan,
        };
      }
      if (outcome.kind === 'denied') {
        return {
          intentId,
          planVersion: nextVersion,
          status: 'denied',
          summary: outcome.summary,
          denied: outcome.denied,
          alternative: outcome.alternative,
        };
      }
      return {
        intentId,
        planVersion: nextVersion,
        status: 'unsupported',
        summary: outcome.summary,
        unsupportedReason: outcome.kind === 'unsupported' ? outcome.unsupportedReason : 'Replan failed',
      };
    },
  };
}
