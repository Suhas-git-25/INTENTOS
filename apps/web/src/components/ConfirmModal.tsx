import { useEffect } from 'react';
import type { ConfirmRefundPrompt } from '../actions/types.js';
import { formatInrFromPaise } from '../utils/money.js';

interface ConfirmModalProps {
  prompt: ConfirmRefundPrompt | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({ prompt, onConfirm, onCancel }: ConfirmModalProps) {
  useEffect(() => {
    if (!prompt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prompt, onCancel]);

  if (!prompt) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-lg border border-red-200 bg-white p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <span className="rounded bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-[#DC2626]">
            High-risk action
          </span>
          <h2 id="confirm-modal-title" className="text-sm font-semibold text-slate-900">
            Confirm Refund
          </h2>
        </div>

        <p className="mt-3 text-sm text-slate-700">
          Refund {formatInrFromPaise(prompt.amountPaise)} on{' '}
          <span className="font-mono font-semibold">{prompt.transactionId}</span> (
          {prompt.merchantName}). This moves money and cannot be undone. Confirm?
        </p>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            Cancel plan
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className="rounded-md bg-[#DC2626] px-3.5 py-2 text-xs font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
          >
            Confirm refund
          </button>
        </div>
      </div>
    </div>
  );
}
