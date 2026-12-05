import { formatInBusinessTz, type AuditEvent } from '@webintentos/shared';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, authorizedRawFetch } from '../api/client.js';
import { useSessionStore } from '../store/sessionStore.js';

interface VerifyResult {
  ok: boolean;
  total: number;
  brokenAt?: number;
}

interface AuditViewerProps {
  initialIntentFilter?: string;
}

export function AuditViewer({ initialIntentFilter = '' }: AuditViewerProps) {
  const { businessTz, nowUtcIso } = useSessionStore();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [intentFilter, setIntentFilter] = useState(initialIntentFilter);
  const [verify, setVerify] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialIntentFilter) {
      setIntentFilter(initialIntentFilter);
    }
  }, [initialIntentFilter]);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    try {
      const qs = intentFilter.trim()
        ? `?intentId=${encodeURIComponent(intentFilter.trim())}`
        : '';
      const [evRes, verRes] = await Promise.all([
        apiFetch<{ events: AuditEvent[] }>(`/api/audit${qs}`),
        apiFetch<VerifyResult>('/api/audit/verify'),
      ]);
      setEvents(evRes.events);
      setVerify(verRes);
    } finally {
      setLoading(false);
    }
  }, [intentFilter]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const handleVerify = async () => {
    const res = await apiFetch<VerifyResult>('/api/audit/verify');
    setVerify(res);
  };

  const handleExportJson = async () => {
    const qs = intentFilter.trim()
      ? `?intentId=${encodeURIComponent(intentFilter.trim())}`
      : '';
    const res = await authorizedRawFetch(`/api/audit/export${qs}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = intentFilter.trim() ? `audit-${intentFilter.trim()}.json` : 'audit-log.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Group events by intentId preserving chronological order
  const groups = new Map<string, AuditEvent[]>();
  for (const ev of events) {
    const list = groups.get(ev.intentId) ?? [];
    list.push(ev);
    groups.set(ev.intentId, list);
  }
  const orderedGroups = Array.from(groups.entries()).reverse();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={intentFilter}
            onChange={(e) => setIntentFilter(e.target.value)}
            placeholder="Filter by intentId…"
            className="w-52 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
          />
          {intentFilter && (
            <button
              type="button"
              onClick={() => setIntentFilter('')}
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAudit()}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          {verify && (
            <span
              data-testid="audit-verify-badge"
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                verify.ok
                  ? 'border-emerald-200 bg-emerald-50 text-[#16A34A]'
                  : 'border-red-300 bg-red-50 text-[#DC2626]'
              }`}
            >
              {verify.ok
                ? `✓ chain intact (${verify.total} events)`
                : `✕ broken at #${verify.brokenAt}`}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleVerify()}
            className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
          >
            Verify integrity
          </button>
          <button
            type="button"
            onClick={() => void handleExportJson()}
            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Export JSON
          </button>
        </div>
      </div>

      {orderedGroups.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          No audit events recorded yet. Submit an intent or switch roles to generate events.
        </div>
      ) : (
        <div className="space-y-4">
          {orderedGroups.map(([gIntentId, gEvents]) => (
            <section
              key={gIntentId}
              className="overflow-hidden rounded-lg border border-slate-200 bg-white"
            >
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs">
                <span className="font-mono font-semibold text-slate-800">{gIntentId}</span>
                <span className="text-slate-500">{gEvents.length} events</span>
              </div>
              <div className="divide-y divide-slate-100">
                {gEvents.map((ev) => (
                  <div key={ev.seq} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                    <span className="w-10 shrink-0 font-mono text-[11px] text-slate-400">
                      #{ev.seq}
                    </span>
                    <span className="w-36 shrink-0 text-[11px] text-slate-500">
                      {formatInBusinessTz(ev.ts, {
                        tz: businessTz,
                        nowUtcIso: nowUtcIso ?? undefined,
                      })}
                    </span>
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      v{ev.planVersion}
                    </span>
                    <span className="w-36 shrink-0 rounded border border-indigo-100 bg-indigo-50/70 px-2 py-0.5 text-center font-mono text-[10px] font-medium text-indigo-800">
                      {ev.type}
                    </span>
                    <span className="w-20 shrink-0 text-[11px] capitalize text-slate-500">
                      {ev.role}
                    </span>
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-700">
                      {JSON.stringify(ev.payload)}
                    </code>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
