import { formatInBusinessTz } from '@webintentos/shared';
import { useState } from 'react';
import { submitClarificationAnswer } from '../executor/intentClient.js';
import { useExecutionStore } from '../store/executionStore.js';
import { useSessionStore } from '../store/sessionStore.js';

export function ClarifyCard() {
  const { intentId, status, question, clarifyError } = useExecutionStore();
  const { businessTz } = useSessionStore();
  const [freeText, setFreeText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (status === 'expired') {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
        <div className="font-semibold">Clarification Expired</div>
        <p className="mt-1">{clarifyError ?? 'This clarification timed out. Please re-submit your intent.'}</p>
      </div>
    );
  }

  if (status !== 'awaiting_clarification' || !question || !intentId) return null;

  const handleOption = async (value: string) => {
    setSubmitting(true);
    try {
      await submitClarificationAnswer(intentId, {
        questionId: question.id,
        kind: 'option',
        value,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFreeText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = freeText.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await submitClarificationAnswer(intentId, {
        questionId: question.id,
        kind: 'free_text',
        value: trimmed,
      });
      setFreeText('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-amber-900">Clarification Needed (Round {question.round}/2)</span>
        <span className="text-[10px] text-amber-700">
          Expires {formatInBusinessTz(question.expiresAt, { tz: businessTz })}
        </span>
      </div>
      <p className="mt-1.5 font-medium text-slate-900">{question.text}</p>

      {clarifyError && (
        <div className="mt-2 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-[#DC2626]">
          {clarifyError}
        </div>
      )}

      <div className="mt-2.5 space-y-1.5">
        {question.options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            disabled={submitting}
            onClick={() => void handleOption(opt.value)}
            className="flex w-full items-center justify-between rounded-md border border-amber-200 bg-white px-3 py-2 text-left font-medium text-slate-800 transition-colors hover:border-[#4F46E5] hover:bg-indigo-50 disabled:opacity-50"
          >
            <span>{opt.label}</span>
            <span className="text-[11px] text-[#4F46E5]">Select →</span>
          </button>
        ))}
      </div>

      <form onSubmit={(e) => void handleFreeText(e)} className="mt-2.5 flex gap-1.5">
        <input
          type="text"
          maxLength={200}
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="Or clarify in your own words…"
          className="flex-1 rounded-md border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
        />
        <button
          type="submit"
          disabled={submitting || !freeText.trim()}
          className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
