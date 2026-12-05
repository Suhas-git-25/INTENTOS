import { runPermittedAlternative } from '../executor/intentClient.js';
import { useExecutionStore } from '../store/executionStore.js';
import { useSessionStore } from '../store/sessionStore.js';

export function DenialCard() {
  const { intentId, planVersion, summary, status, denied, alternative } = useExecutionStore();
  const { role } = useSessionStore();

  if (status !== 'denied' || denied.length === 0 || !intentId) return null;

  const first = denied[0]!;
  const altLabel =
    alternative && alternative.steps.length > 0
      ? alternative.steps.map((s) => `${s.action}(${Object.values(s.args).join(', ')})`).join(' -> ')
      : null;

  return (
    <div
      role="alert"
      className="rounded-lg border-2 border-red-300 bg-red-50/70 p-3.5 text-xs"
    >
      <div className="flex items-center gap-2 font-semibold text-[#DC2626]">
        <span>✕ Permission Denied</span>
      </div>
      <p className="mt-1.5 text-slate-800">
        Your role (<span className="font-semibold capitalize">{role}</span>) can&apos;t do:{' '}
        <span className="font-mono font-semibold">{first.action}</span>. Requires:{' '}
        <span className="font-mono">{first.requiredPermission}</span>.
      </p>
      {denied.length > 1 && (
        <p className="mt-1 text-[11px] text-red-700">
          +{denied.length - 1} more restricted step(s)
        </p>
      )}

      {alternative && alternative.steps.length > 0 && (
        <div className="mt-3 rounded-md border border-red-200 bg-white p-2.5">
          <div className="text-[11px] font-medium text-slate-600">
            Permitted alternative: <span className="font-mono text-slate-800">{altLabel}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              void runPermittedAlternative(intentId, planVersion, summary, alternative)
            }
            className="mt-2 rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
          >
            Run permitted part
          </button>
        </div>
      )}
    </div>
  );
}
