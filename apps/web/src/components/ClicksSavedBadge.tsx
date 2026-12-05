import { useExecutionStore } from '../store/executionStore.js';

export function ClicksSavedBadge() {
  const { clicksSaved } = useExecutionStore();

  if (clicksSaved === null) return null;

  return (
    <span
      data-testid="clicks-saved-badge"
      className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#16A34A]"
    >
      Saved ~{clicksSaved} clicks
    </span>
  );
}
