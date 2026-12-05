import { useSessionStore } from '../store/sessionStore.js';

interface HeroPageProps {
  onNavigate: (path: string) => void;
}

const CAPABILITIES = [
  {
    title: 'Typed Intent Planning',
    detail: 'Gemini emits strict JSON matching PlanSchema (max 8 steps, $ref dataflow). Never prose, never direct DB writes.',
  },
  {
    title: '9-Stage Validator & RBAC',
    detail: 'Schema, registry whitelist, $ref type check, DAG cycle check, role permissions (Analyst/Admin), and allowed-ID guards.',
  },
  {
    title: 'Real-State Execution & Verify',
    detail: 'Sequential client state machine mutates the live Zustand store & REST APIs, then runs per-step verify() predicates.',
  },
  {
    title: 'Recovery & Clarification',
    detail: '2x transient retry with backoff, single replan on precondition failures, and server-owned clarification questions.',
  },
  {
    title: 'High-Risk Confirmation',
    detail: 'Every refund pauses in awaiting_confirm with explicit amount and merchant confirmation + idempotency keys.',
  },
  {
    title: 'SHA-256 Audit Chain',
    detail: 'Every intent, plan, validation, step, verification, and role switch is hash-chained and one-click verifiable.',
  },
] as const;

const SAMPLE_WORKFLOWS = [
  {
    tag: 'Happy Path',
    prompt: "Find why today's failed payments over ₹5,000 failed and prepare a report",
    flow: 'filter_transactions → analyze_failure_cause → generate_report',
  },
  {
    tag: 'Permission Guard',
    prompt: 'Refund transaction T-1042',
    flow: 'Analyst blocked with DenialCard + permitted alternative; Admin runs ConfirmModal',
  },
  {
    tag: 'Failure Recovery',
    prompt: 'Retry the failed payment T-2001',
    flow: 'Chaos gateway_timeout → 2x backoff retries → verified recovery',
  },
  {
    tag: 'Clarification',
    prompt: 'Refund the Acme payment',
    flow: 'Server narrows Acme Retail candidates → ClarifyCard → resumes same intent',
  },
] as const;

export function HeroPage({ onNavigate }: HeroPageProps) {
  const { authenticated, user } = useSessionStore();

  const goToTarget = (consoleTarget: string) => {
    if (authenticated) {
      onNavigate(consoleTarget);
      return;
    }
    onNavigate(`/login?next=${encodeURIComponent(consoleTarget)}`);
  };

  const goToConsole = () => {
    const qs = window.location.search || '';
    goToTarget(`/console${qs}`);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Top Navigation */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5 font-semibold text-slate-900">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#4F46E5] text-xs font-bold text-white">
              W
            </span>
            <span>WebIntentOS</span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              PayOps Console
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => goToTarget('/dev')}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              /dev Console
            </button>
            {authenticated ? (
              <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                {user.name} ({user.role})
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('/login?next=%2Fconsole')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign in
              </button>
            )}
            <button
              type="button"
              onClick={goToConsole}
              className="rounded-lg bg-[#4F46E5] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
            >
              {authenticated ? 'Open Console →' : 'Get Started →'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-6xl grid-cols-12 items-center gap-10 px-6 py-14">
          <div className="col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-[#4F46E5]">
              <span>SNH-WD-05 · Intent-Based Web Navigation</span>
            </div>

            <h1 className="text-4xl font-bold tracking-tight text-slate-950">
              State the goal. Watch the real application execute, verify, and audit.
            </h1>

            <p className="text-base leading-relaxed text-slate-600">
              WebIntentOS turns plain-language payments operations goals into the shortest valid,
              permission-checked workflow directly on live application state —{' '}
              <span className="font-semibold text-slate-900">not a chatbot overlay</span>. The LLM
              only plans; a 10-action registry, server RBAC, per-step state verification, and a
              tamper-evident audit chain drive the dashboard.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                data-testid="get-started-btn"
                onClick={goToConsole}
                className="rounded-lg bg-[#4F46E5] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
              >
                Get Started →
              </button>
              <button
                type="button"
                onClick={() => goToTarget('/console?dev=1')}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Launch with Chaos Controls (?dev=1)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-slate-500">
              <span>640+ seeded INR transactions (IST)</span>
              <span>·</span>
              <span>10 registered actions</span>
              <span>·</span>
              <span>Analyst &amp; Admin RBAC</span>
              <span>·</span>
              <span>SHA-256 hash-chained audit</span>
            </div>
          </div>

          {/* Right Architecture Contrast Card */}
          <div className="col-span-5 rounded-xl bg-[#0B1220] p-5 text-slate-100 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="font-mono text-xs font-semibold text-indigo-400">
                EXECUTION PIPELINE
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                Real Store + REST
              </span>
            </div>

            <ol className="mt-4 space-y-3 text-xs">
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 font-mono text-[11px] font-semibold text-indigo-300">
                  1
                </span>
                <div>
                  <div className="font-semibold text-white">Goal → Typed Plan (Ctrl/Cmd+K)</div>
                  <div className="text-slate-400">
                    Gemini emits JSON steps with <code className="text-indigo-300">$ref</code>{' '}
                    chaining
                  </div>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 font-mono text-[11px] font-semibold text-indigo-300">
                  2
                </span>
                <div>
                  <div className="font-semibold text-white">9-Stage Validation &amp; RBAC</div>
                  <div className="text-slate-400">
                    Checks Zod args, DAG, role permissions, allowed IDs, and view optimization
                  </div>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 font-mono text-[11px] font-semibold text-emerald-300">
                  3
                </span>
                <div>
                  <div className="font-semibold text-white">Execute + State Verify</div>
                  <div className="text-slate-400">
                    Updates table, drawer, analysis &amp; reports; passes only when{' '}
                    <code className="text-emerald-300">verify()</code> is true
                  </div>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 font-mono text-[11px] font-semibold text-amber-300">
                  4
                </span>
                <div>
                  <div className="font-semibold text-white">Recover, Clarify &amp; Audit</div>
                  <div className="text-slate-400">
                    Retries timeouts, replans once, clarifies ambiguity, logs hash-chained trail
                  </div>
                </div>
              </li>
            </ol>

            <div className="mt-5 rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-[11px] text-slate-300">
              <span className="font-semibold text-white">Litmus test:</span> Hide the Intent Bar
              and every action — filters, drawer timelines, failure analysis, comparisons, reports,
              retries, and refunds — remains 100% usable manually.
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Grid */}
      <section className="mx-auto max-w-6xl px-6 py-12">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Platform Capabilities</h2>
            <p className="text-xs text-slate-500">
              Built for deterministic payments operations with verifiable state transitions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          {CAPABILITIES.map((c) => (
            <div
              key={c.title}
              className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
            >
              <h3 className="text-sm font-semibold text-slate-900">{c.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{c.detail}</p>
            </div>
          ))}
        </div>

        {/* Example Goals */}
        <div className="mt-10 rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Try These Goals in the Console
              </h2>
              <p className="text-xs text-slate-500">
                Click Get Started to open PayOps Console and run any intent live.
              </p>
            </div>
            <button
              type="button"
              onClick={goToConsole}
              className="rounded-lg bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Get Started →
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            {SAMPLE_WORKFLOWS.map((w) => (
              <div
                key={w.tag}
                className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-[#4F46E5]">
                  {w.tag}
                </span>
                <p className="mt-1.5 font-medium text-slate-900">&ldquo;{w.prompt}&rdquo;</p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">{w.flow}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
