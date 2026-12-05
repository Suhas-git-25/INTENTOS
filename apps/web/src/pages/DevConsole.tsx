import type { ActionMetadata, ActionName } from '@webintentos/shared';
import { useEffect, useState } from 'react';
import { ACTION_IMPLEMENTATIONS, createBrowserExecCtx } from '../actions/index.js';
import { apiFetch } from '../api/client.js';
import { ConfirmModal } from '../components/ConfirmModal.js';
import { TopBar } from '../components/TopBar.js';
import type { ConfirmRefundPrompt } from '../actions/types.js';
import { useSessionStore } from '../store/sessionStore.js';

const DEFAULT_ARGS: Record<ActionName, string> = {
  navigate_to: JSON.stringify({ view: 'transactions' }, null, 2),
  filter_transactions: JSON.stringify(
    { status: 'failed', dateRange: 'today', minAmountPaise: 500000 },
    null,
    2,
  ),
  open_transaction: JSON.stringify({ id: 'T-1042' }, null, 2),
  get_related_events: JSON.stringify({ transactionId: 'T-2001' }, null, 2),
  analyze_failure_cause: JSON.stringify(
    { transactionIds: ['T-2001', 'T-2002', 'T-2003'] },
    null,
    2,
  ),
  compare_transactions: JSON.stringify({ ids: ['T-1042', 'T-1043'] }, null, 2),
  generate_report: JSON.stringify(
    { period: 'today', groupBy: 'failure_code', filters: { status: 'failed' } },
    null,
    2,
  ),
  export_report: JSON.stringify({ reportId: 'R-1', format: 'csv' }, null, 2),
  retry_payment: JSON.stringify({ transactionId: 'T-2001' }, null, 2),
  issue_refund: JSON.stringify({ transactionId: 'T-1042' }, null, 2),
};

export function DevConsole() {
  const { refreshSession } = useSessionStore();
  const [actions, setActions] = useState<ActionMetadata[]>([]);
  const [selected, setSelected] = useState<ActionName>('filter_transactions');
  const [argsJson, setArgsJson] = useState(DEFAULT_ARGS.filter_transactions);
  const [output, setOutput] = useState<{
    result?: unknown;
    verify?: { ok: boolean; detail: string };
    error?: string;
  } | null>(null);
  const [chaosMode, setChaosMode] = useState('none');
  const [tamperSeq, setTamperSeq] = useState('1');
  const [devStatus, setDevStatus] = useState<string | null>(null);
  const [confirmPrompt, setConfirmPrompt] = useState<{
    prompt: ConfirmRefundPrompt;
    resolve: (ok: boolean) => void;
  } | null>(null);

  useEffect(() => {
    void refreshSession();
    void apiFetch<{ actions: ActionMetadata[] }>('/api/registry').then((r) => setActions(r.actions));
    void apiFetch<{ mode: string }>('/api/dev/chaos')
      .then((r) => setChaosMode(r.mode))
      .catch(() => {});
  }, [refreshSession]);

  const handleSelectAction = (name: ActionName) => {
    setSelected(name);
    setArgsJson(DEFAULT_ARGS[name]);
    setOutput(null);
  };

  const handleRun = async () => {
    setOutput(null);
    try {
      const parsedArgs = JSON.parse(argsJson) as Record<string, unknown>;
      const impl = ACTION_IMPLEMENTATIONS[selected];
      const ctx = createBrowserExecCtx({
        intentId: `dev_${Date.now()}`,
        stepId: 's1',
        stepDelayMs: 100,
        requestConfirm: (prompt) =>
          new Promise<boolean>((resolve) => {
            setConfirmPrompt({ prompt, resolve });
          }),
      });
      const result = await impl.handler(parsedArgs, ctx);
      const verify = await impl.verify(parsedArgs, result, ctx);
      setOutput({ result, verify });
    } catch (err) {
      setOutput({ error: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleChaosChange = async (mode: string) => {
    try {
      const res = await apiFetch<{ mode: string }>('/api/dev/chaos', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      setChaosMode(res.mode);
      setDevStatus(`Chaos mode set to ${res.mode}`);
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Failed to set chaos');
    }
  };

  const handleTamper = async () => {
    try {
      const res = await apiFetch<{ ok: boolean; seq: number }>(`/api/dev/tamper/${tamperSeq}`, {
        method: 'POST',
      });
      setDevStatus(`Tampered audit row #${res.seq}`);
    } catch (err) {
      setDevStatus(err instanceof Error ? err.message : 'Tamper failed');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <TopBar />
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="grid grid-cols-12 gap-5">
          {/* Action Runner */}
          <section className="col-span-7 space-y-3 rounded-lg border border-slate-200 bg-white p-4">
            <h1 className="text-sm font-semibold text-slate-900">Dev Action Runner (No LLM)</h1>
            <div className="flex gap-2">
              <select
                value={selected}
                onChange={(e) => handleSelectAction(e.target.value as ActionName)}
                className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium"
              >
                {Object.keys(DEFAULT_ARGS).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleRun()}
                className="rounded-md bg-[#4F46E5] px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
              >
                Run action
              </button>
            </div>
            <textarea
              rows={7}
              value={argsJson}
              onChange={(e) => setArgsJson(e.target.value)}
              className="w-full rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800"
            />
            {output && (
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                {output.error && <p className="font-medium text-[#DC2626]">Error: {output.error}</p>}
                {output.verify && (
                  <p
                    className={`font-semibold ${
                      output.verify.ok ? 'text-[#16A34A]' : 'text-[#DC2626]'
                    }`}
                  >
                    Verify: {output.verify.ok ? 'PASS' : 'FAIL'} — {output.verify.detail}
                  </p>
                )}
                {output.result !== undefined && (
                  <pre className="max-h-52 overflow-auto font-mono text-[11px] text-slate-700">
                    {JSON.stringify(output.result, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </section>

          {/* Chaos + Tamper */}
          <section className="col-span-5 space-y-4 rounded-lg border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-900">Chaos & Audit Tamper</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600">Chaos Mode</label>
              <select
                value={chaosMode}
                onChange={(e) => void handleChaosChange(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <option value="none">none</option>
                <option value="gateway_timeout">gateway_timeout (2x 503 then succeed)</option>
                <option value="verify_fail">verify_fail (one-shot silent drop)</option>
              </select>
            </div>
            <div className="border-t border-slate-100 pt-3">
              <label className="block text-xs font-medium text-slate-600">
                Tamper Audit Row (seq)
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min={1}
                  value={tamperSeq}
                  onChange={(e) => setTamperSeq(e.target.value)}
                  className="w-24 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleTamper()}
                  className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-red-100"
                >
                  Tamper row
                </button>
              </div>
            </div>
            {devStatus && <p className="text-xs font-medium text-slate-700">{devStatus}</p>}
          </section>
        </div>

        {/* Registry Table */}
        <section className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Action Registry ({actions.length} actions)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Permission</th>
                  <th className="px-3 py-2 font-medium">Risk</th>
                  <th className="px-3 py-2 font-medium">setsView</th>
                  <th className="px-3 py-2 font-medium">Clicks</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {actions.map((a) => (
                  <tr key={a.name}>
                    <td className="px-3 py-2 font-mono font-medium text-slate-900">{a.name}</td>
                    <td className="px-3 py-2 text-slate-600">{a.permission}</td>
                    <td className="px-3 py-2 text-slate-600">{a.risk}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{String(a.setsView)}</td>
                    <td className="px-3 py-2 text-slate-600">{a.manualClicks}</td>
                    <td className="px-3 py-2 text-slate-600">{a.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <ConfirmModal
        prompt={confirmPrompt?.prompt ?? null}
        onConfirm={() => {
          confirmPrompt?.resolve(true);
          setConfirmPrompt(null);
        }}
        onCancel={() => {
          confirmPrompt?.resolve(false);
          setConfirmPrompt(null);
        }}
      />
    </div>
  );
}
