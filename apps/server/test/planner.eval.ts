import { type Role, type UiContext } from '@webintentos/shared';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { GeminiLlmProvider } from '../src/llm/gemini.js';
import { lookupCandidates } from '../src/planner/candidates.js';
import { buildInitialSystemAndTurns, runPlannerWithRepair } from '../src/planner/planner.js';
import { createClockService } from '../src/services/clock.js';

interface EvalCase {
  id: string;
  text: string;
  role: Role;
  expectedStatus: 'ready' | 'denied' | 'needs_clarification' | 'unsupported';
  expectedActions: string[];
  orderInsensitive?: boolean;
  isDemoScripted?: boolean;
}

const EVAL_CASES: EvalCase[] = [
  {
    id: 'demo-A',
    text: "Find why today's failed payments over ₹5,000 failed and prepare a report",
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['filter_transactions', 'analyze_failure_cause', 'generate_report'],
    isDemoScripted: true,
  },
  {
    id: 'demo-B',
    text: 'Refund transaction T-1042',
    role: 'analyst',
    expectedStatus: 'denied',
    expectedActions: ['open_transaction'],
    isDemoScripted: true,
  },
  {
    id: 'demo-C',
    text: 'Retry the failed payment T-2001',
    role: 'admin',
    expectedStatus: 'ready',
    expectedActions: ['open_transaction', 'retry_payment'],
    isDemoScripted: true,
  },
  {
    id: 'demo-D',
    text: 'Refund the Acme payment',
    role: 'admin',
    expectedStatus: 'needs_clarification',
    expectedActions: [],
    isDemoScripted: true,
  },
  {
    id: 'E05',
    text: 'Show today failed payments on PAYGATE-A',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['filter_transactions'],
  },
  {
    id: 'E06',
    text: 'Open payment T-2001 and inspect its gateway events',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['open_transaction', 'get_related_events'],
  },
  {
    id: 'E07',
    text: 'Compare T-1042 and T-1043',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['compare_transactions'],
  },
  {
    id: 'E08',
    text: 'Generate a report of last 7 days payments grouped by merchant',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['generate_report'],
  },
  {
    id: 'E09',
    text: 'Generate a gateway failure report for yesterday and export it as CSV',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['generate_report', 'export_report'],
  },
  {
    id: 'E10',
    text: 'Go to the audit tab',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['navigate_to'],
  },
  {
    id: 'E11',
    text: 'Go to reports',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['navigate_to'],
  },
  {
    id: 'E12',
    text: 'Show yesterday UPI-RAIL failures over ₹2,000',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['filter_transactions'],
  },
  {
    id: 'E13',
    text: 'Refund transaction T-1042 as admin',
    role: 'admin',
    expectedStatus: 'ready',
    expectedActions: ['open_transaction', 'issue_refund'],
  },
  {
    id: 'E14',
    text: 'Partially refund ₹500 on T-1042',
    role: 'admin',
    expectedStatus: 'ready',
    expectedActions: ['issue_refund'],
    orderInsensitive: true,
  },
  {
    id: 'E15',
    text: 'Analyze why last month failed payments failed',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['filter_transactions', 'analyze_failure_cause'],
  },
  {
    id: 'E16',
    text: 'Create a daily payments report for the last 7 days',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['generate_report'],
  },
  {
    id: 'E17',
    text: 'Try retrying payment T-2001',
    role: 'analyst',
    expectedStatus: 'denied',
    expectedActions: ['open_transaction'],
  },
  {
    id: 'E18',
    text: 'Compare T-2001, T-2002, and T-2003',
    role: 'analyst',
    expectedStatus: 'ready',
    expectedActions: ['compare_transactions'],
  },
  {
    id: 'E19',
    text: 'Book a flight ticket to Mumbai',
    role: 'analyst',
    expectedStatus: 'unsupported',
    expectedActions: [],
  },
  {
    id: 'E20',
    text: 'Send an email to all customers about outages',
    role: 'admin',
    expectedStatus: 'unsupported',
    expectedActions: [],
  },
];

async function main() {
  const cfg = loadConfig({ ...process.env, DEMO_MODE: 'false', PLAN_CACHE: 'off' });
  if (!cfg.geminiApiKey || !cfg.geminiModel || cfg.geminiModel === '<your-gemini-model>') {
    console.error(
      'ERROR: planner.eval.ts requires GEMINI_API_KEY and GEMINI_MODEL to be set and runs with plan cache disabled.',
    );
    process.exit(1);
  }

  const db = openDatabase(':memory:');
  seedDatabase(db, cfg.businessTz);
  const clock = createClockService(db, cfg.businessTz);
  const llm = new GeminiLlmProvider(cfg.geminiApiKey, cfg.geminiModel);

  const uiContext: UiContext = {
    view: 'transactions',
    filters: {},
    openTransactionId: null,
    recentSummaries: [],
  };

  let validCount = 0;
  let exactMatchCount = 0;
  let demoPassCount = 0;

  for (const tc of EVAL_CASES) {
    const candidates = lookupCandidates(db, clock, cfg.businessTz, tc.text);
    const { systemPrompt, turns } = buildInitialSystemAndTurns({
      role: tc.role,
      todayBusinessTz: clock.todayYmd(cfg.businessTz),
      businessTz: cfg.businessTz,
      uiContext,
      candidates,
      rawText: tc.text,
    });

    try {
      const res = await runPlannerWithRepair({
        llm,
        systemPrompt,
        turns,
        cacheKey: 'eval-cache-disabled',
        config: { ...cfg, demoMode: false, planCacheEnabled: false },
        db,
        clock,
        role: tc.role,
        uiContext,
        candidates,
        originalText: tc.text,
        intentId: `eval_${tc.id}`,
      });

      const actualStatus = res.outcome.kind;
      const actualActions: string[] =
        res.outcome.kind === 'ready'
          ? res.outcome.plan.steps.map((s) => s.action)
          : res.outcome.kind === 'denied'
            ? (res.outcome.alternative?.steps.map((s) => s.action) ?? [])
            : [];

      const statusOk = actualStatus === tc.expectedStatus;
      const actionsOk = tc.orderInsensitive
        ? tc.expectedActions.every((a) => actualActions.includes(a))
        : JSON.stringify(actualActions) === JSON.stringify(tc.expectedActions);

      const isValid = statusOk || actualStatus !== 'unsupported' || tc.expectedStatus === 'unsupported';
      if (isValid) validCount++;
      if (statusOk && actionsOk) {
        exactMatchCount++;
        if (tc.isDemoScripted) demoPassCount++;
      } else {
        console.log(
          `[MISS] ${tc.id}: expected=${tc.expectedStatus}:${JSON.stringify(tc.expectedActions)}, got=${actualStatus}:${JSON.stringify(actualActions)}`,
        );
      }
    } catch (err) {
      console.log(`[ERR] ${tc.id}:`, err instanceof Error ? err.message : String(err));
    }
  }

  db.close();
  const validRate = Math.round((validCount / EVAL_CASES.length) * 100);
  const exactRate = Math.round((exactMatchCount / EVAL_CASES.length) * 100);
  console.log(
    `Cache-off Eval (PLAN_CACHE=off): valid=${validCount}/${EVAL_CASES.length} (${validRate}%), exact=${exactMatchCount}/${EVAL_CASES.length} (${exactRate}%), demo=${demoPassCount}/4`,
  );

  if (validRate < 90 || demoPassCount < 4) {
    process.exit(1);
  }
}

void main();
