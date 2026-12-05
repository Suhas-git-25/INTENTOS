import { formatInBusinessTz, type Transaction } from '@webintentos/shared';
import { useAppStore } from '../store/appStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { formatInrFromPaise } from '../utils/money.js';

interface TransactionDrawerProps {
  onManualRetry?: (txn: Transaction) => void;
  onManualRefund?: (txn: Transaction) => void;
}

export function TransactionDrawer({ onManualRetry, onManualRefund }: TransactionDrawerProps) {
  const { drawer, closeDrawer } = useAppStore();
  const { role, nowUtcIso, businessTz } = useSessionStore();

  if (!drawer.open) return null;

  const txn = drawer.transaction;
  const canRetry =
    txn &&
    txn.status === 'failed' &&
    (txn.failureCode === 'GATEWAY_TIMEOUT' || txn.failureCode === 'BANK_DOWNTIME');
  const canRefund = txn && (txn.status === 'success' || txn.status === 'partially_refunded');

  return (
    <aside
      aria-label="Transaction details"
      className="fixed inset-y-0 right-0 z-40 flex w-[420px] flex-col border-l border-slate-200 bg-white shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
        <div>
          <h2 className="font-mono text-sm font-semibold text-slate-900">
            {drawer.id ?? 'Transaction'}
          </h2>
          {txn && (
            <p className="text-xs text-slate-500">
              {txn.merchantName ?? txn.merchantId} · {formatInrFromPaise(txn.amountPaise)}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={closeDrawer}
          className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          Close
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {drawer.loading && <p className="text-xs text-slate-500">Loading transaction…</p>}

        {txn && (
          <>
            <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div>
                <dt className="text-slate-500">Status</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{txn.status}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Failure Code</dt>
                <dd className="mt-0.5 font-mono text-slate-900">{txn.failureCode ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Gateway / Method</dt>
                <dd className="mt-0.5 text-slate-900">
                  {txn.gateway} · {txn.method}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Attempts</dt>
                <dd className="mt-0.5 text-slate-900">{txn.attempts}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Timestamp</dt>
                <dd className="mt-0.5 text-slate-900">
                  {formatInBusinessTz(txn.createdAt, {
                    tz: businessTz,
                    nowUtcIso: nowUtcIso ?? undefined,
                  })}
                </dd>
              </div>
              {txn.refundedPaise !== undefined && txn.refundedPaise > 0 && (
                <div className="col-span-2">
                  <dt className="text-slate-500">Refunded so far</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {formatInrFromPaise(txn.refundedPaise)}
                  </dd>
                </div>
              )}
            </dl>

            {(onManualRetry || onManualRefund) && (
              <div className="flex items-center gap-2">
                {onManualRetry && canRetry && (
                  <button
                    type="button"
                    disabled={role !== 'admin'}
                    title={role !== 'admin' ? 'Admin role required to retry payment' : undefined}
                    onClick={() => onManualRetry(txn)}
                    className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Retry payment
                  </button>
                )}
                {onManualRefund && canRefund && (
                  <button
                    type="button"
                    disabled={role !== 'admin'}
                    title={role !== 'admin' ? 'Admin role required to issue refund' : undefined}
                    onClick={() => onManualRefund(txn)}
                    className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Issue refund
                  </button>
                )}
                {role !== 'admin' && (canRetry || canRefund) && (
                  <span className="text-[11px] text-slate-500">Switch to Admin to mutate</span>
                )}
              </div>
            )}

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Payment Events ({drawer.events.length})
              </h3>
              {drawer.events.length === 0 ? (
                <p className="text-xs text-slate-500">No payment events recorded.</p>
              ) : (
                <ol className="space-y-2 border-l border-slate-200 pl-3">
                  {drawer.events.map((ev) => (
                    <li key={ev.id} className="relative text-xs">
                      <span className="font-mono font-medium text-slate-800">{ev.kind}</span>
                      <span className="ml-2 text-[11px] text-slate-400">
                        {formatInBusinessTz(ev.ts, {
                          tz: businessTz,
                          nowUtcIso: nowUtcIso ?? undefined,
                        })}
                      </span>
                      <p className="mt-0.5 text-slate-600">{ev.detail}</p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
