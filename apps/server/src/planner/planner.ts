import {
  AppException,
  PlannerOutputSchema,
  type PlannerOutput,
  type Role,
  type UiContext,
} from '@webintentos/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { LlmProvider, LlmTurn } from '../llm/provider.js';
import type { ClockService } from '../services/clock.js';
import { clarificationCacheKey, initialCacheKey, loadPlanCache } from './cache.js';
import type { CandidateRecord } from './candidates.js';
import {
  buildInitialTurns,
  buildRepairTurns,
  buildSystemPrompt,
} from './prompts.js';
import { validatePlannerOutput, type ValidationOutcome } from './validator.js';

export interface PlanExecutionResult {
  rawOutput: PlannerOutput;
  outcome: ValidationOutcome;
  cacheHit: boolean;
  latencyMs: number;
  promptTokens?: number;
  candidateTokens?: number;
}

function parseJsonFromLlm(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonStr = fenceMatch ? fenceMatch[1]! : trimmed;
  return JSON.parse(jsonStr);
}

export async function runPlannerWithRepair(params: {
  llm: LlmProvider | null;
  systemPrompt: string;
  turns: LlmTurn[];
  cacheKey: string;
  config: AppConfig;
  db: Db;
  clock: ClockService;
  role: Role;
  uiContext: UiContext;
  candidates: CandidateRecord[];
  originalText: string;
  chosenOptionValue?: string;
  clarificationAnswer?: string;
  isClarificationPhase?: boolean;
  logger?: FastifyBaseLogger;
  intentId: string;
}): Promise<PlanExecutionResult> {
  const {
    llm,
    systemPrompt,
    turns,
    cacheKey,
    config,
    db,
    clock,
    role,
    uiContext,
    candidates,
    originalText,
    chosenOptionValue,
    clarificationAnswer,
    isClarificationPhase,
    logger,
    intentId,
  } = params;

  const candidateIds = candidates.map((c) => c.id);
  const validate = (raw: unknown): { parsed: PlannerOutput; outcome: ValidationOutcome } => {
    const parsed = PlannerOutputSchema.parse(raw);
    const outcome = validatePlannerOutput(parsed, {
      role,
      uiContext,
      db,
      clock,
      businessTz: config.businessTz,
      candidateIds,
      chosenOptionValue,
      originalText,
      clarificationAnswer,
    });
    return { parsed, outcome };
  };

  // 1. Check plan cache if DEMO_MODE=true and cache enabled
  if (config.demoMode && config.planCacheEnabled) {
    const cache = loadPlanCache();
    const cached = cache[cacheKey];
    if (cached) {
      let cacheValidForLiveCandidates = true;
      if (cached.status === 'needs_clarification' && cached.question) {
        const liveSet = new Set(candidateIds);
        const cachedOptValues = cached.question.options.map((o) => o.value);
        if (
          cachedOptValues.length === 0 ||
          !cachedOptValues.every((v) => liveSet.has(v))
        ) {
          cacheValidForLiveCandidates = false;
        }
      }

      if (cacheValidForLiveCandidates) {
        const { parsed, outcome } = validate(cached);
        logger?.info(
          { intentId, cacheHit: true, outcome: outcome.kind },
          'Planner served from cache',
        );
        return {
          rawOutput: parsed,
          outcome,
          cacheHit: true,
          latencyMs: 2,
        };
      }
    }
  }

  // 2. Call live LLM if configured
  if (!llm) {
    return {
      rawOutput: {
        status: 'unsupported',
        summary: originalText.slice(0, 200),
        steps: [],
        unsupportedReason: config.demoMode
          ? 'Intent not in DEMO_MODE plan cache and GEMINI_API_KEY is not configured.'
          : 'GEMINI_API_KEY is not configured.',
      },
      outcome: {
        kind: 'unsupported',
        summary: originalText.slice(0, 200),
        unsupportedReason: config.demoMode
          ? 'Intent not in DEMO_MODE plan cache and GEMINI_API_KEY is not configured.'
          : 'GEMINI_API_KEY is not configured.',
      },
      cacheHit: false,
      latencyMs: 0,
    };
  }

  let llmRes;
  try {
    llmRes = await llm.generatePlanJson({ systemPrompt, turns, timeoutMs: 8000 });
  } catch (err) {
    if (err instanceof AppException && err.appError.code === 'PLANNER_TIMEOUT') {
      if (config.planCacheEnabled) {
        const cache = loadPlanCache();
        const fallback = cache[cacheKey];
        if (fallback) {
          const { parsed, outcome } = validate(fallback);
          return { rawOutput: parsed, outcome, cacheHit: true, latencyMs: 8000 };
        }
      }
      if (isClarificationPhase) {
        throw err;
      }
      const timeoutOut: PlannerOutput = {
        status: 'unsupported',
        summary: originalText.slice(0, 200),
        steps: [],
        unsupportedReason: 'planner_timeout',
      };
      return {
        rawOutput: timeoutOut,
        outcome: {
          kind: 'unsupported',
          summary: timeoutOut.summary,
          unsupportedReason: 'planner_timeout',
        },
        cacheHit: false,
        latencyMs: 8000,
      };
    }
    throw err;
  }

  try {
    const parsedJson = parseJsonFromLlm(llmRes.rawText);
    const { parsed, outcome } = validate(parsedJson);
    logger?.info(
      {
        intentId,
        cacheHit: false,
        latencyMs: llmRes.latencyMs,
        promptTokens: llmRes.promptTokens,
        candidateTokens: llmRes.candidateTokens,
        outcome: outcome.kind,
      },
      'Planner succeeded',
    );
    return {
      rawOutput: parsed,
      outcome,
      cacheHit: false,
      latencyMs: llmRes.latencyMs,
      promptTokens: llmRes.promptTokens,
      candidateTokens: llmRes.candidateTokens,
    };
  } catch (firstErr) {
    // One auto-repair retry
    const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    const repairTurns = buildRepairTurns(turns, llmRes.rawText, errMsg);
    const repairRes = await llm.generatePlanJson({
      systemPrompt,
      turns: repairTurns,
      timeoutMs: 8000,
    });
    try {
      const repairedJson = parseJsonFromLlm(repairRes.rawText);
      const { parsed, outcome } = validate(repairedJson);
      logger?.info(
        {
          intentId,
          cacheHit: false,
          repaired: true,
          latencyMs: llmRes.latencyMs + repairRes.latencyMs,
          outcome: outcome.kind,
        },
        'Planner succeeded after auto-repair',
      );
      return {
        rawOutput: parsed,
        outcome,
        cacheHit: false,
        latencyMs: llmRes.latencyMs + repairRes.latencyMs,
        promptTokens: (llmRes.promptTokens ?? 0) + (repairRes.promptTokens ?? 0),
        candidateTokens: (llmRes.candidateTokens ?? 0) + (repairRes.candidateTokens ?? 0),
      };
    } catch (secondErr) {
      const reason = secondErr instanceof Error ? secondErr.message : 'Validation failed';
      logger?.warn({ intentId, error: reason }, 'Planner output rejected after repair retry');
      const rejectedOut: PlannerOutput = {
        status: 'unsupported',
        summary: originalText.slice(0, 200),
        steps: [],
        unsupportedReason: `Invalid planner output: ${reason}`,
      };
      return {
        rawOutput: rejectedOut,
        outcome: {
          kind: 'unsupported',
          summary: rejectedOut.summary,
          unsupportedReason: rejectedOut.unsupportedReason!,
        },
        cacheHit: false,
        latencyMs: llmRes.latencyMs + repairRes.latencyMs,
      };
    }
  }
}

export function buildCacheKeyForIntent(
  text: string,
  role: Role,
  clarificationAnswerValue?: string,
): string {
  if (clarificationAnswerValue !== undefined) {
    return clarificationCacheKey(text, role, clarificationAnswerValue);
  }
  return initialCacheKey(text, role);
}

export function buildInitialSystemAndTurns(params: {
  role: Role;
  todayBusinessTz: string;
  businessTz: string;
  uiContext: UiContext;
  candidates: CandidateRecord[];
  rawText: string;
}): { systemPrompt: string; turns: LlmTurn[] } {
  return {
    systemPrompt: buildSystemPrompt({
      role: params.role,
      todayBusinessTz: params.todayBusinessTz,
      businessTz: params.businessTz,
      uiContext: params.uiContext,
      candidates: params.candidates,
      recentSummaries: params.uiContext.recentSummaries ?? [],
    }),
    turns: buildInitialTurns(params.rawText),
  };
}
