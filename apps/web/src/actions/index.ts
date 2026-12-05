import { apiFetch, authorizedRawFetch } from '../api/client.js';
import { useAppStore } from '../store/appStore.js';
import {
  analyzeFailureCauseHandler,
  compareTransactionsHandler,
  exportReportHandler,
  filterTransactionsHandler,
  generateReportHandler,
  getRelatedEventsHandler,
  issueRefundHandler,
  navigateToHandler,
  openTransactionHandler,
  retryPaymentHandler,
} from './handlers.js';
import {
  EXEC_STEP_DELAY_MS,
  type ActionImplementationMap,
  type ConfirmRefundPrompt,
  type ExecCtx,
} from './types.js';
import {
  analyzeFailureCauseVerify,
  compareTransactionsVerify,
  exportReportVerify,
  filterTransactionsVerify,
  generateReportVerify,
  getRelatedEventsVerify,
  issueRefundVerify,
  navigateToVerify,
  openTransactionVerify,
  retryPaymentVerify,
} from './verify.js';

export * from './types.js';

export const ACTION_IMPLEMENTATIONS: ActionImplementationMap = {
  navigate_to: {
    handler: navigateToHandler as ActionImplementationMap['navigate_to']['handler'],
    verify: navigateToVerify as ActionImplementationMap['navigate_to']['verify'],
  },
  filter_transactions: {
    handler: filterTransactionsHandler as ActionImplementationMap['filter_transactions']['handler'],
    verify: filterTransactionsVerify as ActionImplementationMap['filter_transactions']['verify'],
  },
  open_transaction: {
    handler: openTransactionHandler as ActionImplementationMap['open_transaction']['handler'],
    verify: openTransactionVerify as ActionImplementationMap['open_transaction']['verify'],
  },
  get_related_events: {
    handler: getRelatedEventsHandler as ActionImplementationMap['get_related_events']['handler'],
    verify: getRelatedEventsVerify as ActionImplementationMap['get_related_events']['verify'],
  },
  analyze_failure_cause: {
    handler: analyzeFailureCauseHandler as ActionImplementationMap['analyze_failure_cause']['handler'],
    verify: analyzeFailureCauseVerify as ActionImplementationMap['analyze_failure_cause']['verify'],
  },
  compare_transactions: {
    handler: compareTransactionsHandler as ActionImplementationMap['compare_transactions']['handler'],
    verify: compareTransactionsVerify as ActionImplementationMap['compare_transactions']['verify'],
  },
  generate_report: {
    handler: generateReportHandler as ActionImplementationMap['generate_report']['handler'],
    verify: generateReportVerify as ActionImplementationMap['generate_report']['verify'],
  },
  export_report: {
    handler: exportReportHandler as ActionImplementationMap['export_report']['handler'],
    verify: exportReportVerify as ActionImplementationMap['export_report']['verify'],
  },
  retry_payment: {
    handler: retryPaymentHandler as ActionImplementationMap['retry_payment']['handler'],
    verify: retryPaymentVerify as ActionImplementationMap['retry_payment']['verify'],
  },
  issue_refund: {
    handler: issueRefundHandler as ActionImplementationMap['issue_refund']['handler'],
    verify: issueRefundVerify as ActionImplementationMap['issue_refund']['verify'],
  },
};

export async function browserDownloadUrl(
  path: string,
  filename: string,
): Promise<{ filename: string; bytes: number }> {
  const res = await authorizedRawFetch(path);
  if (!res.ok) {
    throw new Error(`Export failed with HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { filename, bytes: blob.size };
}

export function createBrowserExecCtx(options: {
  intentId: string;
  stepId: string;
  stepDelayMs?: number;
  requestConfirm?: (prompt: ConfirmRefundPrompt) => Promise<boolean>;
}): ExecCtx {
  return {
    getAppState: () => useAppStore.getState(),
    apiFetch,
    downloadUrl: browserDownloadUrl,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    stepDelayMs: options.stepDelayMs ?? EXEC_STEP_DELAY_MS,
    intentId: options.intentId,
    stepId: options.stepId,
    requestConfirm: options.requestConfirm,
  };
}
