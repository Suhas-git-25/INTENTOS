import { useAppStore } from '../store/appStore.js';

export function AnalysisCard() {
  const { analysis, inlinePanel, dismissInlinePanel, openTransaction, loadRelatedEvents } =
    useAppStore();

  if (inlinePanel !== 'analysis' || !analysis) return null;

  const { result } = analysis;

  const handleOpenEvidence = async (id: string) => {
    await openTransaction(id);
    await loadRelatedEvents(id);
  };

  return (
    <section
      aria-label="Failure root cause analysis"
      className="rounded-lg border border-indigo-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
              Failure Analysis
            </span>
            <h3 className="text-sm font-semibold text-slate-900">
              Top Cause: {result.topCause}
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Analyzed {result.analyzedCount} failed transactions
            {result.skippedIds.length > 0
              ? ` · ${result.skippedIds.length} non-failed excluded`
              : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={dismissInlinePanel}
          className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          Dismiss
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        {result.groups.map((group) => (
          <div
            key={group.cause}
            className="rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">{group.cause}</span>
              <span className="font-medium text-slate-700">
                {group.count} ({group.share}%)
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#4F46E5]"
                style={{ width: `${Math.min(100, group.share)}%` }}
              />
            </div>
            <p className="mt-1.5 text-slate-600">{group.recommendedAction}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Evidence:</span>
              {group.evidenceTxnIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => void handleOpenEvidence(id)}
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50"
                >
                  {id}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
