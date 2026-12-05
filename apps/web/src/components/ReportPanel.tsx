import {
  formatInBusinessTz,
  type DateRangeEnum,
  type ReportGroupBy,
  type ReportInput,
} from '@webintentos/shared';
import { useState } from 'react';
import { useAppStore } from '../store/appStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { formatInrFromPaise } from '../utils/money.js';

interface ReportPanelProps {
  onCreateReport: (input: ReportInput) => Promise<void>;
  onExportReport: (reportId: string, format: 'csv' | 'json') => Promise<void>;
}

export function ReportPanel({ onCreateReport, onExportReport }: ReportPanelProps) {
  const { report, analysis, setView } = useAppStore();
  const { businessTz, nowUtcIso } = useSessionStore();
  const [showBuilder, setShowBuilder] = useState(false);
  const [period, setPeriod] = useState<DateRangeEnum>('today');
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('failure_code');
  const [statusFilter, setStatusFilter] = useState<string>('failed');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onCreateReport({
        period,
        groupBy,
        filters: statusFilter ? { status: statusFilter as 'failed' | 'success' } : undefined,
      });
      setShowBuilder(false);
    } finally {
      setBusy(false);
    }
  };

  const matchingAnalysis =
    analysis && report && analysis.filtersSnapshot === report.filtersSnapshot ? analysis : null;

  return (
    <div className="space-y-4">
      {showBuilder && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4"
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Period</label>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as DateRangeEnum)}
              className="mt-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="last_7d">Last 7 days</option>
              <option value="last_month">Last month</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Group By</label>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as ReportGroupBy)}
              className="mt-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
            >
              <option value="failure_code">Failure code</option>
              <option value="merchant">Merchant</option>
              <option value="gateway">Gateway</option>
              <option value="day">Day</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="mt-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
            >
              <option value="">All</option>
              <option value="failed">Failed</option>
              <option value="success">Success</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {busy ? 'Generating…' : 'Create report'}
          </button>
          <button
            type="button"
            onClick={() => setShowBuilder(false)}
            className="rounded-md px-2.5 py-1.5 text-xs text-slate-500 hover:bg-slate-100"
          >
            Cancel
          </button>
        </form>
      )}

      {!report ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No report generated yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Generate a report manually or ask the Intent Bar to prepare one.
          </p>
          <button
            type="button"
            onClick={() => setShowBuilder(true)}
            className="mt-4 rounded-md bg-[#4F46E5] px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            New report
          </button>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                  {report.reportId}
                </span>
                <h2 className="text-sm font-semibold text-slate-900">{report.title}</h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Generated{' '}
                {formatInBusinessTz(report.generatedAt, {
                  tz: businessTz,
                  nowUtcIso: nowUtcIso ?? undefined,
                })}{' '}
                · {report.resolvedRange.label}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBuilder((v) => !v)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                New report
              </button>
              <button
                type="button"
                onClick={() => void onExportReport(report.reportId, 'csv')}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => void onExportReport(report.reportId, 'json')}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Export JSON
              </button>
            </div>
          </div>

          {matchingAnalysis && (
            <div className="flex items-center justify-between rounded-md border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs">
              <span className="text-slate-700">
                <strong className="text-indigo-900">Why it failed:</strong>{' '}
                {matchingAnalysis.result.topCause} (
                {matchingAnalysis.result.groups[0]?.share ?? 0}% across{' '}
                {matchingAnalysis.result.analyzedCount} failures)
              </span>
              <button
                type="button"
                onClick={() => setView('transactions')}
                className="font-medium text-[#4F46E5] hover:underline"
              >
                View in transactions
              </button>
            </div>
          )}

          {report.rows.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No matching transactions in {report.resolvedRange.label}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-medium">Group</th>
                    <th className="px-3 py-2 text-right font-medium">Count</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 text-right font-medium">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.rows.map((row) => (
                    <tr key={row.key}>
                      <td className="px-3 py-2 font-medium text-slate-900">{row.label}</td>
                      <td className="px-3 py-2 text-right text-slate-700">{row.count}</td>
                      <td className="px-3 py-2 text-right text-slate-700">
                        {formatInrFromPaise(row.amountPaise)}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-600">{row.sharePct}%</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <tr>
                    <td className="px-3 py-2">
                      Total ({report.totals.groupCount} groups
                      {report.totals.excludedCount > 0
                        ? `, ${report.totals.excludedCount} excluded`
                        : ''}
                      )
                    </td>
                    <td className="px-3 py-2 text-right">{report.totals.count}</td>
                    <td className="px-3 py-2 text-right">
                      {formatInrFromPaise(report.totals.amountPaise)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {report.totals.count > 0 ? '100%' : '0%'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
