import type { ActionName } from '@webintentos/shared';
import type { AppState } from '../store/appStore.js';

export const EXEC_STEP_DELAY_MS = 500;

export interface ConfirmRefundPrompt {
  transactionId: string;
  amountPaise: number;
  merchantName: string;
}

export interface ExecCtx {
  getAppState: () => AppState;
  apiFetch: <T>(path: string, options?: RequestInit & { idempotencyKey?: string }) => Promise<T>;
  downloadUrl: (path: string, filename: string) => Promise<{ filename: string; bytes: number }>;
  sleep: (ms: number) => Promise<void>;
  stepDelayMs: number;
  intentId: string;
  stepId: string;
  requestConfirm?: (prompt: ConfirmRefundPrompt) => Promise<boolean>;
}

export type ActionHandler<A = Record<string, unknown>, R = unknown> = (
  args: A,
  ctx: ExecCtx,
) => Promise<R>;

export type ActionVerify<A = Record<string, unknown>, R = unknown> = (
  args: A,
  result: R,
  ctx: ExecCtx,
) => Promise<{ ok: boolean; detail: string }>;

export interface ActionImplementation {
  handler: ActionHandler;
  verify: ActionVerify;
}

export type ActionImplementationMap = Record<ActionName, ActionImplementation>;
