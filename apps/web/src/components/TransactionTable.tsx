import {
  FailureCodeSchema,
  GatewaySchema,
  TransactionStatusSchema,
  formatInBusinessTz,
  type DateRangeEnum,
  type FailureCode,
  type Gateway,
  type TransactionStatus,
} from '@webintentos/shared';
import { useState } from 'react';
import { useAppStore, type ActiveFilterState } from '../store/appStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { formatInrFromPaise } from '../utils/money.js';

const STATUS_BADGE: Record<TransactionStatus, string> = {
  success: 'bg-emerald-50 text-[#16A34A] border-emerald-200',
  failed: 'bg-red-50 text-[#DC2626] border-red-200',
  pending: 'bg-amber-50 text-[#D97706] border-amber-200',
  refunded: 'bg-slate-100 text-slate-700 border-slate-300',
  partially_refunded: 'bg-indigo-50 text-[#4F46E5] border-indigo-200',
};

interface TransactionTableProps {
  onAnalyzeFiltered?: () => void;
  onCompareSelected?: () => void;
}

export function TransactionTable({ onAnalyzeFiltered, onCompareSelected }: TransactionTableProps) {
  const {
    transactions,
    merchants,
    filters,
    resolvedRange,
    loadingTransactions,
    selectedTxnIds,
    flashedTxnIds,
    applyFilters,
    clearFilterKey,
    openTransaction,
    loadRelatedEvents,
    toggleSelectedTxn,
  } = useAppStore();
  const { nowUtcIso, businessTz } = useSessionStore();
  const [minRupeesDraft, setMinRupeesDraft] = useState('');

  const handleOpenRow = async (id: string) => {
    await openTransaction(id);
    await loadRelatedEvents(id);
  };

  const updateFilter = (patch: Partial<ActiveFilterState>) => {
    void applyFilters({ ...filters, ...patch });
  };

  const activeChips: Array<{ key: keyof ActiveFilterState; label: string }> = [];
  if (filters.status) activeChips.push({ key: 'status', label: `Status: ${filters.status}` });
  if (filters.dateRange) {
    const drLabel =
      typeof filters.dateRange === 'string'
        ? filters.dateRange
        : `${filters.dateRange.from}..${filters.dateRange.to}`;
    activeChips.push({ key: 'dateRange', label: `Period: ${drLabel}` });
  }
  if (filters.merchantId) {
    const mName = merchants.find((m) => m.id === filters.merchantId)?.name ?? filters.merchantId;
    activeChips.push({ key: 'merchantId', label: `Merchant: ${mName}` });
  }
  if (filters.minAmountPaise !== undefined) {
    activeChips.push({
      key: 'minAmountPaise',
      label: `Min: ${formatInrFromPaise(filters.minAmountPaise)}`,
    });
  }
  if (filters.maxAmountPaise !== undefined) {
    activeChips.push({
      key: 'maxAmountPaise',
      label: `Max: ${formatInrFromPaise(filters.maxAmountPaise)}`,
    });
  }
  if (filters.failureCode) {
    activeChips.push({ key: 'failureCode', label: `Failure: ${filters.failureCode}` });
  }
  if (filters.gateway) {
    activeChips.push({ key: 'gateway', label: `Gateway: ${filters.gateway}` });
  }

  return (
    <div className="space-y-3">
      {/* Manual Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <select
          aria-label="Filter by status"
          value={filters.status ?? ''}
          onChange={(e) =>
            updateFilter({ status: (e.target.value || undefined) as TransactionStatus | undefined })
          }
          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="">All statuses</option>
          {TransactionStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by date range"
          value={typeof filters.dateRange === 'string' ? filters.dateRange : ''}
          onChange={(e) =>
            updateFilter({ dateRange: (e.target.value || undefined) as DateRangeEnum | undefined })
          }
          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="">All dates</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="last_7d">Last 7 days</option>
          <option value="last_month">Last month</option>
        </select>

        <select
          aria-label="Filter by merchant"
          value={filters.merchantId ?? ''}
          onChange={(e) => updateFilter({ merchantId: e.target.value || undefined })}
          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="">All merchants</option>
          {merchants.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by failure code"
          value={filters.failureCode ?? ''}
          onChange={(e) =>
            updateFilter({ failureCode: (e.target.value || undefined) as FailureCode | undefined })
          }
          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="">All failure codes</option>
          {FailureCodeSchema.options.map((fc) => (
            <option key={fc} value={fc}>
              {fc}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by gateway"
          value={filters.gateway ?? ''}
          onChange={(e) =>
            updateFilter({ gateway: (e.target.value || undefined) as Gateway | undefined })
          }
          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="">All gateways</option>
          {GatewaySchema.options.map((gw) => (
            <option key={gw} value={gw}>
              {gw}
            </option>
          ))}
        </select>

        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const num = Number(minRupeesDraft);
            updateFilter({
              minAmountPaise:
                minRupeesDraft.trim() && !Number.isNaN(num) && num >= 0
                  ? Math.round(num * 100)
                  : undefined,
            });
          }}
        >
          <input
            type="number"
            min={0}
            placeholder="Min ₹"
            value={minRupeesDraft}
            onChange={(e) => setMinRupeesDraft(e.target.value)}
            className="w-24 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700"
          />
          <button
            type="submit"
            className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Apply
          </button>
        </form>

        <div className="ml-auto flex items-center gap-2">
          {onCompareSelected && (
            <button
              type="button"
              disabled={selectedTxnIds.length < 2 || selectedTxnIds.length > 4}
              onClick={onCompareSelected}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Compare ({selectedTxnIds.length})
            </button>
          )}
          {onAnalyzeFiltered && (
            <button
              type="button"
              disabled={transactions.filter((t) => t.status === 'failed').length === 0}
              onClick={onAnalyzeFiltered}
              className="rounded-md bg-[#4F46E5] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Analyze failures
            </button>
          )}
        </div>
      </div>

      {/* Active filter chips & resolved range */}
      {(activeChips.length > 0 || resolvedRange) && (
        <div className="flex flex-wrap items-center gap-2">
          {activeChips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700"
            >
              {chip.label}
              <button
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={() => void clearFilterKey(chip.key)}
                className="rounded-full px-1 hover:bg-indigo-100"
              >
                ×
              </button>
            </span>
          ))}
          {resolvedRange && (
            <span className="ml-auto text-xs text-slate-500">{resolvedRange.label}</span>
          )}
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
          <span>{loadingTransactions ? 'Loading transactions…' : `${transactions.length} transactions`}</span>
          <span>TZ: {businessTz}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="w-8 px-3 py-2.5"></th>
                <th className="px-3 py-2.5 font-medium">ID</th>
                <th className="px-3 py-2.5 font-medium">Merchant</th>
                <th className="px-3 py-2.5 font-medium">Amount</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Failure Code</th>
                <th className="px-3 py-2.5 font-medium">Gateway</th>
                <th className="px-3 py-2.5 font-medium">Time (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No transactions match the current filters.
                  </td>
                </tr>
              ) : (
                transactions.map((txn) => {
                  const isFlashed = flashedTxnIds.includes(txn.id);
                  const isChecked = selectedTxnIds.includes(txn.id);
                  return (
                    <tr
                      key={txn.id}
                      onClick={() => void handleOpenRow(txn.id)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                        isFlashed ? 'row-flash' : ''
                      }`}
                    >
                      <td
                        className="px-3 py-2.5"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectedTxn(txn.id);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          aria-label={`Select ${txn.id}`}
                          className="rounded border-slate-300 text-[#4F46E5]"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-slate-900">{txn.id}</td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {txn.merchantName ?? txn.merchantId}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        {formatInrFromPaise(txn.amountPaise)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[txn.status]}`}
                        >
                          {txn.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                        {txn.failureCode ?? '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{txn.gateway}</td>
                      <td className="px-3 py-2.5 text-slate-500">
                        {formatInBusinessTz(txn.createdAt, {
                          tz: businessTz,
                          nowUtcIso: nowUtcIso ?? undefined,
                        })}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
