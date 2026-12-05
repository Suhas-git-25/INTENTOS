import { useState } from 'react';
import { cancelActiveIntent } from '../executor/intentClient.js';
import type { PlanExecutionStatus, StepStatus } from '../executor/stepMachine.js';
import { useAppStore } from '../store/appStore.js';
import { useExecutionStore } from '../store/executionStore.js';
import { ClarifyCard } from './ClarifyCard.js';
import { DenialCard } from './DenialCard.js';
import { PlanCard } from './PlanCard.js';

const PLAN_STATUS_STYLE: Record<PlanExecutionStatus, string> = {
  idle: 'bg-slate-100 text-slate-600',
  planning: 'bg-indigo-50 text-[#4F46E5]',
  awaiting_clarification: 'bg-amber-50 text-[#D97706]',
  awaiting_approval: 'bg-indigo-50 text-[#4F46E5]',
  running: 'bg-indigo-50 text-[#4F46E5]',
  completed: 'bg-emerald-50 text-[#16A34A]',
  partial: 'bg-amber-50 text-[#D97706]',
  failed: 'bg-red-50 text-[#DC2626]',
  denied: 'bg-red-50 text-[#DC2626]',
  cancelled: 'bg-slate-100 text-slate-600',
  expired: 'bg-amber-50 text-[#D97706]',
  unsupported: 'bg-slate-100 text-slate-700',
};

function StepIcon({ status, retryAttempt }: { status: StepStatus; retryAttempt: number }) {
  switch (status) {
    case 'pending':
      return <span className="font-mono text-slate-400">○</span>;
    case 'running':
      return (
        <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
      );
    case 'verifying':
      return <span className="animate-pulse text-xs font-bold text-[#4F46E5]">🛡</span>;
    case 'verified':
      return <span className="font-bold text-[#16A34A]">✓</span>;
    case 'failed':
      return <span className="font-bold text-[#DC2626]">✕</span>;
    case 'retrying':
      return (
        <span className="font-semibold text-[#D97706]">↻ {retryAttempt}/2</span>
      );
    case 'replanning':
      return <span className="animate-pulse font-semibold text-[#4F46E5]">↻</span>;
    case 'skipped':
      return <span className="font-bold text-slate-400">–</span>;
    case 'awaiting_confirm':
      return <span className="font-bold text-[#D97706]">⚠</span>;
  }
}

interface ExecutionPanelProps {
  onJumpToAudit: (intentId: string) => void;
}

export function ExecutionPanel({ onJumpToAudit }: ExecutionPanelProps) {
  const {
    intentId,
    planVersion,
    summary,
    status,
    steps,
    partialSummary,
    unsupportedReason,
    reviewFirst,
    setReviewFirst,
  } = useExecutionStore();
  const { setView } = useAppStore();
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);

  const isCancellable =
    status === 'running' ||
    status === 'awaiting_clarification' ||
    status === 'awaiting_approval';

  return (
    <aside
      aria-live="polite"
      className="sticky top-4 flex max-h-[calc(100vh-9rem)] w-[380px] shrink-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm"
    >
      {/* Header */}
      <div className="border-b border-slate-100 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Execution Panel
            </h2>
            {intentId && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                v{planVersion}
              </span>
            )}
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${PLAN_STATUS_STYLE[status]}`}
          >
            {status.replace('_', ' ')}
          </span>
        </div>

        {summary && (
          <p className="mt-2 text-xs font-medium text-slate-900" data-testid="intent-summary">
            {summary}
          </p>
        )}

        <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-slate-500">
          <input
            type="checkbox"
            checked={reviewFirst}
            onChange={(e) => setReviewFirst(e.target.checked)}
            className="rounded border-slate-300 text-[#4F46E5]"
          />
          <span>Review first before executing</span>
        </label>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {status === 'idle' && (
          <p className="py-8 text-center text-xs text-slate-400">
            Enter a goal in the Intent Bar or pick an example chip above.
          </p>
        )}

        {status === 'planning' && (
          <div className="space-y-2">
            <div className="h-10 animate-pulse rounded-md bg-slate-100" />
            <div className="h-10 animate-pulse rounded-md bg-slate-100" />
          </div>
        )}

        <PlanCard />
        <DenialCard />
        <ClarifyCard />

        {status === 'unsupported' && (
          <div className="rounded-lg border border-slate-300 bg-slate-50 p-3.5 text-xs text-slate-700">
            <div className="font-semibold text-slate-900">Unsupported Request</div>
            <p className="mt-1">{unsupportedReason ?? 'This goal is outside registered actions.'}</p>
          </div>
        )}

        {steps.length > 0 && (
          <ol className="space-y-2">
            {steps.map((s) => {
              const expanded = expandedStepId === s.step.id;
              return (
                <li
                  key={s.step.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 text-xs transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedStepId(expanded ? null : s.step.id)}
                    className="flex w-full items-start gap-2.5 p-2.5 text-left"
                  >
                    <span className="mt-0.5 flex h-4 w-6 shrink-0 items-center justify-center text-xs">
                      <StepIcon status={s.status} retryAttempt={s.retryAttempt} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {s.step.id} · {s.step.action}
                        </span>
                        <span className="shrink-0 text-[10px] capitalize text-slate-500">
                          {s.status.replace('_', ' ')}
                          {s.durationMs !== undefined ? ` · ${s.durationMs}ms` : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">{s.step.rationale}</p>
                      {s.resultSummary && s.status === 'verified' && (
                        <p className="mt-1 text-[11px] font-medium text-[#16A34A]">
                          {s.resultSummary}
                        </p>
                      )}
                      {s.error && s.status === 'failed' && (
                        <p className="mt-1 text-[11px] font-medium text-[#DC2626]">
                          {s.error.message}
                        </p>
                      )}
                    </div>
                  </button>

                  {expanded && (
                    <div className="space-y-1.5 border-t border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-700">Args:</span>{' '}
                        <code className="break-all font-mono text-[10px]">
                          {JSON.stringify(s.step.args)}
                        </code>
                      </div>
                      {s.verifyDetail && (
                        <div>
                          <span className="font-semibold text-slate-700">Verification:</span>{' '}
                          {s.verifyDetail}
                        </div>
                      )}
                      {intentId && (
                        <button
                          type="button"
                          onClick={() => {
                            setView('audit');
                            onJumpToAudit(intentId);
                          }}
                          className="font-medium text-[#4F46E5] hover:underline"
                        >
                          View in Audit {s.auditSeq ? `(#${s.auditSeq})` : ''} →
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {partialSummary && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs">
            <div className="font-semibold text-amber-900">Partial Outcome Summary</div>
            {partialSummary.done.length > 0 && (
              <div className="mt-1.5">
                <span className="font-medium text-emerald-800">Completed:</span>
                <ul className="mt-0.5 list-disc pl-4 text-slate-700">
                  {partialSummary.done.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              </div>
            )}
            {partialSummary.notDone.length > 0 && (
              <div className="mt-1.5">
                <span className="font-medium text-red-800">Not completed:</span>
                <ul className="mt-0.5 list-disc pl-4 text-slate-700">
                  {partialSummary.notDone.map((n) => (
                    <li key={n.stepId}>
                      <span className="font-mono">{n.stepId}</span> ({n.action}): {n.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      {isCancellable && (
        <div className="border-t border-slate-100 p-3">
          <button
            type="button"
            onClick={() => void cancelActiveIntent()}
            className="w-full rounded-md border border-slate-200 bg-white py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel running plan
          </button>
        </div>
      )}
    </aside>
  );
}
