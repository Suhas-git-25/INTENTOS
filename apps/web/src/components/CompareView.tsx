import { formatInBusinessTz } from '@webintentos/shared';
import { useAppStore } from '../store/appStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { formatInrFromPaise } from '../utils/money.js';

export function CompareView() {
  const { compare, inlinePanel, dismissInlinePanel } = useAppStore();
  const { businessTz, nowUtcIso } = useSessionStore();

  if (inlinePanel !== 'compare' || !compare) return null;

  const fields: Array<{ key: string; label: string; render: (idx: number) => string }> = [
    { key: 'merchantId', label: 'Merchant', render: (i) => compare.rows[i]!.merchantName ?? compare.rows[i]!.merchantId },
    { key: 'amountPaise', label: 'Amount', render: (i) => formatInrFromPaise(compare.rows[i]!.amountPaise) },
    { key: 'status', label: 'Status', render: (i) => compare.rows[i]!.status },
    { key: 'failureCode', label: 'Failure Code', render: (i) => compare.rows[i]!.failureCode ?? '—' },
    { key: 'gateway', label: 'Gateway', render: (i) => compare.rows[i]!.gateway },
    { key: 'method', label: 'Method', render: (i) => compare.rows[i]!.method },
    { key: 'attempts', label: 'Attempts', render: (i) => String(compare.rows[i]!.attempts) },
    {
      key: 'createdAt',
      label: 'Time (IST)',
      render: (i) =>
        formatInBusinessTz(compare.rows[i]!.createdAt, {
          tz: businessTz,
          nowUtcIso: nowUtcIso ?? undefined,
        }),
    },
  ];

  return (
    <section
      aria-label="Transaction comparison"
      className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Comparing {compare.rows.length} Transactions
          </h3>
          <p className="text-xs text-slate-500">
            Differing fields:{' '}
            {compare.differingFields.length > 0 ? compare.differingFields.join(', ') : 'none'}
          </p>
        </div>
        <button
          type="button"
          onClick={dismissInlinePanel}
          className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
        >
          Dismiss
        </button>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 pr-3 font-medium">Field</th>
              {compare.rows.map((r) => (
                <th key={r.id} className="px-3 py-2 font-mono font-semibold text-slate-900">
                  {r.id}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {fields.map((f) => {
              const differs = compare.differingFields.includes(f.key);
              return (
                <tr key={f.key} className={differs ? 'bg-amber-50/50' : ''}>
                  <td className="py-2 pr-3 font-medium text-slate-600">{f.label}</td>
                  {compare.rows.map((r, idx) => (
                    <td key={r.id} className="px-3 py-2 text-slate-800">
                      {f.render(idx)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
