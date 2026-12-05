import { useEffect, useRef, useState } from 'react';
import { submitNewIntent } from '../executor/intentClient.js';
import { useExecutionStore } from '../store/executionStore.js';

const DEMO_CHIPS = [
  "Find why today's failed payments over ₹5,000 failed and prepare a report",
  'Refund transaction T-1042',
  'Retry the failed payment T-2001',
  'Refund the Acme payment',
] as const;

export function IntentBar() {
  const { status, history } = useExecutionStore();
  const [text, setText] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isPlanning = status === 'planning';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || isPlanning) return;
    setShowHistory(false);
    void submitNewIntent(text);
  };

  const handleChip = (chipText: string) => {
    setText(chipText);
    setShowHistory(false);
    if (!isPlanning) {
      void submitNewIntent(chipText);
    }
  };

  return (
    <div className="border-b border-slate-200 bg-white px-5 py-3">
      <div className="relative">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              ref={inputRef}
              type="text"
              value={text}
              onFocus={() => history.length > 0 && setShowHistory(true)}
              onBlur={() => setTimeout(() => setShowHistory(false), 150)}
              onChange={(e) => setText(e.target.value)}
              placeholder="What do you want to get done?"
              aria-label="Intent input"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 pr-20 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#4F46E5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              Ctrl+K
            </kbd>
          </div>
          <button
            type="submit"
            disabled={isPlanning || !text.trim()}
            className="rounded-lg bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPlanning ? 'Planning…' : 'Run intent'}
          </button>
        </form>

        {showHistory && history.length > 0 && (
          <div className="absolute left-0 right-24 top-full z-30 mt-1 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Recent Intents
            </div>
            {history.map((h) => (
              <button
                key={h.intentId}
                type="button"
                onMouseDown={() => handleChip(h.text)}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
              >
                <span className="truncate">{h.text}</span>
                <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                  {h.status}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {isPlanning && (
        <div className="mt-2 flex items-center gap-2 text-xs text-indigo-700">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#4F46E5]" />
          <span>Planning… validating permissions and shortest workflow</span>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-slate-400">Examples:</span>
        {DEMO_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={isPlanning}
            onClick={() => handleChip(chip)}
            className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>
    </div>
  );
}
