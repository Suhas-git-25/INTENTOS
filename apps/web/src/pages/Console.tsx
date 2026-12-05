import type { ReportInput, Transaction } from '@webintentos/shared';
import { useEffect, useState } from 'react';
import {
  ACTION_IMPLEMENTATIONS,
  createBrowserExecCtx,
  type ConfirmRefundPrompt,
} from '../actions/index.js';
import { AnalysisCard } from '../components/AnalysisCard.js';
import { AuditViewer } from '../components/AuditViewer.js';
import { ChaosToggle } from '../components/ChaosToggle.js';
import { ClicksSavedBadge } from '../components/ClicksSavedBadge.js';
import { CompareView } from '../components/CompareView.js';
import { ConfirmModal } from '../components/ConfirmModal.js';
import { ExecutionPanel } from '../components/ExecutionPanel.js';
import { IntentBar } from '../components/IntentBar.js';
import { ReportPanel } from '../components/ReportPanel.js';
import { TopBar } from '../components/TopBar.js';
import { TransactionDrawer } from '../components/TransactionDrawer.js';
import { TransactionTable } from '../components/TransactionTable.js';
import { restorePendingIntent } from '../executor/intentClient.js';
import { useAppStore } from '../store/appStore.js';
import { useExecutionStore } from '../store/executionStore.js';
import { useSessionStore } from '../store/sessionStore.js';

export function Console() {
  const {
    view,
    setView,
    loadMerchants,
    applyFilters,
    transactions,
    selectedTxnIds,
    actionError,
    setActionError,
  } = useAppStore();
  const { refreshSession } = useSessionStore();
  const { confirmModal, resolveConfirmModal } = useExecutionStore();

  const [manualConfirm, setManualConfirm] = useState<{
    prompt: ConfirmRefundPrompt;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const [auditIntentFilter, setAuditIntentFilter] = useState('');

  useEffect(() => {
    void refreshSession();
    void loadMerchants();
    void applyFilters({});
    void restorePendingIntent();
  }, [refreshSession, loadMerchants, applyFilters]);

  const runManualAction = async (
    action: keyof typeof ACTION_IMPLEMENTATIONS,
    args: Record<string, unknown>,
  ) => {
    setActionError(null);
    try {
      const ctx = createBrowserExecCtx({
        intentId: `manual_${Date.now()}`,
        stepId: 's1',
        stepDelayMs: 0,
        requestConfirm: (prompt) =>
          new Promise<boolean>((resolve) => {
            setManualConfirm({ prompt, resolve });
          }),
      });
      await ACTION_IMPLEMENTATIONS[action].handler(args, ctx);
    } catch (err) {
      if (err instanceof Error && err.message !== 'Refund cancelled by user') {
        setActionError(err.message);
      }
    }
  };

  const handleAnalyzeFiltered = () => {
    const failedIds = transactions.filter((t) => t.status === 'failed').map((t) => t.id);
    if (failedIds.length === 0) return;
    void runManualAction('analyze_failure_cause', { transactionIds: failedIds });
  };

  const handleCompareSelected = () => {
    if (selectedTxnIds.length < 2 || selectedTxnIds.length > 4) return;
    void runManualAction('compare_transactions', { ids: selectedTxnIds });
  };

  const handleCreateReport = async (input: ReportInput) => {
    await runManualAction('generate_report', input as unknown as Record<string, unknown>);
  };

  const handleExportReport = async (reportId: string, format: 'csv' | 'json') => {
    await runManualAction('export_report', { reportId, format });
  };

  const handleManualRetry = (txn: Transaction) => {
    void runManualAction('retry_payment', { transactionId: txn.id });
  };

  const handleManualRefund = (txn: Transaction) => {
    void runManualAction('issue_refund', { transactionId: txn.id });
  };

  const activeConfirmPrompt = confirmModal?.prompt ?? manualConfirm?.prompt ?? null;

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC]">
      <TopBar
        clicksSavedSlot={<ClicksSavedBadge />}
        chaosSlot={<ChaosToggle />}
      />

      <IntentBar />

      <div className="flex flex-1 gap-5 px-5 py-4">
        <main className="min-w-0 flex-1 space-y-4">
          <div className="flex items-center gap-1 border-b border-slate-200">
            {(['transactions', 'reports', 'audit'] as const).map((tab) => {
              const active = view === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setView(tab)}
                  className={`border-b-2 px-3 py-2 text-xs font-medium capitalize transition-colors ${
                    active
                      ? 'border-[#4F46E5] text-[#4F46E5]'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          {actionError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {actionError}
            </div>
          )}

          {view === 'transactions' && (
            <>
              <AnalysisCard />
              <CompareView />
              <TransactionTable
                onAnalyzeFiltered={handleAnalyzeFiltered}
                onCompareSelected={handleCompareSelected}
              />
            </>
          )}

          {view === 'reports' && (
            <ReportPanel
              onCreateReport={handleCreateReport}
              onExportReport={handleExportReport}
            />
          )}

          {view === 'audit' && <AuditViewer initialIntentFilter={auditIntentFilter} />}
        </main>

        <ExecutionPanel onJumpToAudit={(id) => setAuditIntentFilter(id)} />
      </div>

      <TransactionDrawer
        onManualRetry={handleManualRetry}
        onManualRefund={handleManualRefund}
      />

      <ConfirmModal
        prompt={activeConfirmPrompt}
        onConfirm={() => {
          if (confirmModal) {
            resolveConfirmModal(true);
          } else if (manualConfirm) {
            manualConfirm.resolve(true);
            setManualConfirm(null);
          }
        }}
        onCancel={() => {
          if (confirmModal) {
            resolveConfirmModal(false);
          } else if (manualConfirm) {
            manualConfirm.resolve(false);
            setManualConfirm(null);
          }
        }}
      />
    </div>
  );
}
