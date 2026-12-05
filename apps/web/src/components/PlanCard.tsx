import { approveAndRunPendingPlan, cancelActiveIntent } from '../executor/intentClient.js';
import { useExecutionStore } from '../store/executionStore.js';

export function PlanCard() {
  const { status, summary, pendingPlan } = useExecutionStore();

  if (status !== 'awaiting_approval' || !pendingPlan) return null;

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-xs">
      <div className="font-semibold text-indigo-950">Review Plan Before Running</div>
      <p className="mt-1 text-slate-700">{summary}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-4 text-slate-600">
        {pendingPlan.steps.map((s) => (
          <li key={s.id}>
            <span className="font-mono font-medium text-slate-800">{s.action}</span> — {s.rationale}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void approveAndRunPendingPlan()}
          className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          Approve & Run
        </button>
        <button
          type="button"
          onClick={() => void cancelActiveIntent()}
          className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
