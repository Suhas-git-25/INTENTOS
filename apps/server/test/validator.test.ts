import { AppException, type UiContext } from '@webintentos/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import type { LlmProvider } from '../src/llm/provider.js';
import { runPlannerWithRepair } from '../src/planner/planner.js';
import { validatePlannerOutput } from '../src/planner/validator.js';
import { createClockService } from '../src/services/clock.js';

const UI_CTX: UiContext = {
  view: 'transactions',
  filters: {},
  openTransactionId: null,
  recentSummaries: [],
};

describe('validator pipeline', () => {
  it('validates schema, registry, $ref paths, DAG cycles, RBAC denial + alternative, allowedIds, and preconditions', async () => {
    const cfg = loadConfig({ DEMO_MODE: 'true', DB_PATH: ':memory:' });
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db, cfg.businessTz);
      const clock = createClockService(db, cfg.businessTz);

      const baseCtx = {
        role: 'admin' as const,
        uiContext: UI_CTX,
        db,
        clock,
        businessTz: cfg.businessTz,
        candidateIds: ['T-1042'],
        originalText: 'Refund transaction T-1042',
      };

      // Unknown action rejected
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Unknown',
            steps: [{ id: 's1', action: 'delete_everything', args: {}, rationale: 'bad', dependsOn: [] }],
          },
          baseCtx,
        ),
      ).toThrowError(AppException);

      // Missing $ref dependency rejected
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Missing dep',
            steps: [
              { id: 's1', action: 'filter_transactions', args: { status: 'failed' }, rationale: 'f', dependsOn: [] },
              {
                id: 's2',
                action: 'analyze_failure_cause',
                args: { transactionIds: { $ref: 'steps.s1.result.transactionIds' } },
                rationale: 'a',
                dependsOn: [],
              },
            ],
          },
          baseCtx,
        ),
      ).toThrow(/without listing it in dependsOn/);

      // Invalid $ref output field rejected
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Bad ref field',
            steps: [
              { id: 's1', action: 'filter_transactions', args: { status: 'failed' }, rationale: 'f', dependsOn: [] },
              {
                id: 's2',
                action: 'analyze_failure_cause',
                args: { transactionIds: { $ref: 'steps.s1.result.nonExistent' } },
                rationale: 'a',
                dependsOn: ['s1'],
              },
            ],
          },
          baseCtx,
        ),
      ).toThrow(/Invalid \$ref output path/);

      // Cycle rejected
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Cycle',
            steps: [
              { id: 's1', action: 'open_transaction', args: { id: 'T-1042' }, rationale: '1', dependsOn: ['s2'] },
              { id: 's2', action: 'get_related_events', args: { transactionId: 'T-1042' }, rationale: '2', dependsOn: ['s1'] },
            ],
          },
          baseCtx,
        ),
      ).toThrow(/cycle/);

      // RBAC analyst denial returns alternative without denied step
      const deniedOutcome = validatePlannerOutput(
        {
          status: 'ready',
          summary: 'Refund T-1042',
          steps: [
            { id: 's1', action: 'open_transaction', args: { id: 'T-1042' }, rationale: 'show', dependsOn: [] },
            { id: 's2', action: 'issue_refund', args: { transactionId: 'T-1042' }, rationale: 'refund', dependsOn: ['s1'] },
          ],
        },
        { ...baseCtx, role: 'analyst' },
      );
      expect(deniedOutcome.kind).toBe('denied');
      if (deniedOutcome.kind === 'denied') {
        expect(deniedOutcome.denied[0]!.action).toBe('issue_refund');
        expect(deniedOutcome.alternative?.steps.map((s) => s.action)).toEqual(['open_transaction']);
      }

      // allowedIds rejects unlisted write target
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Refund unlisted',
            steps: [{ id: 's1', action: 'issue_refund', args: { transactionId: 'T-9999' }, rationale: 'r', dependsOn: [] }],
          },
          baseCtx,
        ),
      ).toThrow(/unlisted transaction/);

      // Static precondition: refund amount > remaining
      expect(() =>
        validatePlannerOutput(
          {
            status: 'ready',
            summary: 'Over-refund',
            steps: [
              {
                id: 's1',
                action: 'issue_refund',
                args: { transactionId: 'T-1042', amountPaise: 99_999_900 },
                rationale: 'r',
                dependsOn: [],
              },
            ],
          },
          baseCtx,
        ),
      ).toThrow(/exceeds remaining refundable/);

      // Auto-repair succeeds on second attempt when LLM initially emits invalid JSON
      let call = 0;
      const mockLlm: LlmProvider = {
        async generatePlanJson() {
          call++;
          if (call === 1) {
            return { rawText: '{"status":"ready","summary":"bad"', latencyMs: 10 };
          }
          return {
            rawText: JSON.stringify({
              status: 'ready',
              summary: 'Open T-1042',
              steps: [
                { id: 's1', action: 'open_transaction', args: { id: 'T-1042' }, rationale: 'open', dependsOn: [] },
              ],
            }),
            latencyMs: 12,
          };
        },
      };
      const repaired = await runPlannerWithRepair({
        llm: mockLlm,
        systemPrompt: 'sys',
        turns: [{ role: 'user', text: 'open T-1042' }],
        cacheKey: 'no-cache-hit',
        config: { ...cfg, demoMode: false, planCacheEnabled: false },
        db,
        clock,
        role: 'analyst',
        uiContext: UI_CTX,
        candidates: [],
        originalText: 'open T-1042',
        intentId: 'int_repair',
      });
      expect(call).toBe(2);
      expect(repaired.outcome.kind).toBe('ready');
    } finally {
      db.close();
    }
  });
});
