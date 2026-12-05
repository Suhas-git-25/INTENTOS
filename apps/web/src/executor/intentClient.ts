import type {
  ClarificationAnswer,
  IntentResponse,
  ValidatedPlan,
} from '@webintentos/shared';
import { ApiClientError, apiFetch } from '../api/client.js';
import { useExecutionStore } from '../store/executionStore.js';
import { executePlan, getCurrentUiContext } from './executor.js';

const PENDING_INTENT_STORAGE_KEY = 'webintentos_pending_intent_id';

function savePendingIntentId(id: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (id) window.localStorage.setItem(PENDING_INTENT_STORAGE_KEY, id);
    else window.localStorage.removeItem(PENDING_INTENT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getSavedPendingIntentId(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(PENDING_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function handleIntentResponse(res: IntentResponse, rawText?: string): Promise<void> {
  const store = useExecutionStore.getState();

  if (res.status === 'needs_clarification' && res.question) {
    savePendingIntentId(res.intentId);
    store.setClarificationNeeded({
      intentId: res.intentId,
      planVersion: res.planVersion,
      summary: res.summary,
      question: res.question,
      originalText: rawText,
    });
    return;
  }

  savePendingIntentId(null);

  if (res.status === 'denied' && res.denied) {
    store.setDenied({
      intentId: res.intentId,
      planVersion: res.planVersion,
      summary: res.summary,
      denied: res.denied,
      alternative: res.alternative ?? null,
    });
    return;
  }

  if (res.status === 'unsupported') {
    store.setUnsupported({
      intentId: res.intentId,
      planVersion: res.planVersion,
      summary: res.summary,
      reason: res.unsupportedReason ?? 'Unsupported request.',
    });
    return;
  }

  if (res.status === 'expired') {
    store.setExpired(res.intentId, res.summary);
    return;
  }

  if (res.status === 'ready' && res.plan) {
    const awaitApproval = store.reviewFirst;
    store.setReadyPlan({
      intentId: res.intentId,
      planVersion: res.planVersion,
      summary: res.summary,
      plan: res.plan,
      awaitApproval,
    });
    if (!awaitApproval) {
      await executePlan(res.intentId, res.planVersion, res.plan);
    }
  }
}

export async function submitNewIntent(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  const store = useExecutionStore.getState();
  store.startPlanning(trimmed);

  try {
    const res = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({
        text: trimmed,
        uiContext: getCurrentUiContext(),
      }),
    });
    store.pushHistory({ text: trimmed, intentId: res.intentId, status: res.status });
    await handleIntentResponse(res, trimmed);
  } catch (err) {
    savePendingIntentId(null);
    store.setUnsupported({
      intentId: store.intentId ?? 'unknown',
      planVersion: 1,
      summary: trimmed,
      reason: err instanceof Error ? err.message : 'Failed to plan intent',
    });
  }
}

export async function submitClarificationAnswer(
  intentId: string,
  clarification: ClarificationAnswer,
): Promise<void> {
  const store = useExecutionStore.getState();
  store.setClarifyError(null);
  try {
    const res = await apiFetch<IntentResponse>('/api/intents', {
      method: 'POST',
      body: JSON.stringify({
        intentId,
        clarification,
        uiContext: getCurrentUiContext(),
      }),
    });
    await handleIntentResponse(res);
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (err.appError.code === 'INTENT_EXPIRED') {
        savePendingIntentId(null);
        store.setExpired(intentId, store.summary);
        return;
      }
      store.setClarifyError(err.message);
      return;
    }
    store.setClarifyError(err instanceof Error ? err.message : 'Clarification failed');
  }
}

export async function restorePendingIntent(): Promise<void> {
  const savedId = getSavedPendingIntentId();
  if (!savedId) return;
  try {
    const res = await apiFetch<IntentResponse>(`/api/intents/${encodeURIComponent(savedId)}`);
    if (res.status === 'needs_clarification' || res.status === 'expired') {
      await handleIntentResponse(res);
    } else {
      savePendingIntentId(null);
    }
  } catch {
    savePendingIntentId(null);
  }
}

export async function approveAndRunPendingPlan(): Promise<void> {
  const store = useExecutionStore.getState();
  if (!store.intentId || !store.pendingPlan) return;
  store.setReadyPlan({
    intentId: store.intentId,
    planVersion: store.planVersion,
    summary: store.summary,
    plan: store.pendingPlan,
    awaitApproval: false,
  });
  await executePlan(store.intentId, store.planVersion, store.pendingPlan);
}

export async function runPermittedAlternative(
  intentId: string,
  planVersion: number,
  summary: string,
  alternative: ValidatedPlan,
): Promise<void> {
  const store = useExecutionStore.getState();
  store.setReadyPlan({
    intentId,
    planVersion,
    summary: `${summary} (permitted subset)`,
    plan: alternative,
    awaitApproval: false,
  });
  await executePlan(intentId, planVersion, alternative);
}

export async function cancelActiveIntent(): Promise<void> {
  const store = useExecutionStore.getState();
  store.requestCancel();
  savePendingIntentId(null);
  if (store.intentId) {
    try {
      await apiFetch(`/api/intents/${encodeURIComponent(store.intentId)}/cancel`, {
        method: 'POST',
      });
    } catch {
      // ignore if already finished
    }
  }
  if (store.status === 'awaiting_clarification' || store.status === 'awaiting_approval') {
    store.skipRemainingSteps('Cancelled by user');
    store.finishExecution('cancelled', null, null);
  }
}
