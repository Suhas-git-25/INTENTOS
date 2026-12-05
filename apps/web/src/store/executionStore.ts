import type {
  DeniedStepInfo,
  ServerQuestion,
  ValidatedPlan,
} from '@webintentos/shared';
import { create } from 'zustand';
import type { ConfirmRefundPrompt } from '../actions/types.js';
import {
  createInitialStepState,
  transitionStep,
  type ExecutionStepState,
  type PartialSummary,
  type PlanExecutionStatus,
  type StepEvent,
} from '../executor/stepMachine.js';

export interface HistoryEntry {
  text: string;
  intentId: string;
  status: string;
}

export interface ExecutionState {
  intentId: string | null;
  planVersion: number;
  originalText: string;
  summary: string;
  status: PlanExecutionStatus;
  steps: ExecutionStepState[];
  pendingPlan: ValidatedPlan | null;
  denied: DeniedStepInfo[];
  alternative: ValidatedPlan | null;
  question: ServerQuestion | null;
  clarifyError: string | null;
  unsupportedReason: string | null;
  partialSummary: PartialSummary | null;
  clicksSaved: number | null;
  reviewFirst: boolean;
  cancelRequested: boolean;
  confirmModal: {
    prompt: ConfirmRefundPrompt;
    resolve: (confirmed: boolean) => void;
  } | null;
  history: HistoryEntry[];

  setReviewFirst: (val: boolean) => void;
  startPlanning: (text: string) => void;
  setClarificationNeeded: (params: {
    intentId: string;
    planVersion: number;
    summary: string;
    question: ServerQuestion;
    originalText?: string;
  }) => void;
  setClarifyError: (msg: string | null) => void;
  setDenied: (params: {
    intentId: string;
    planVersion: number;
    summary: string;
    denied: DeniedStepInfo[];
    alternative: ValidatedPlan | null;
  }) => void;
  setUnsupported: (params: {
    intentId: string;
    planVersion: number;
    summary: string;
    reason: string;
  }) => void;
  setExpired: (intentId: string, summary: string) => void;
  setReadyPlan: (params: {
    intentId: string;
    planVersion: number;
    summary: string;
    plan: ValidatedPlan;
    awaitApproval: boolean;
  }) => void;
  appendReplannedSteps: (planVersion: number, newPlan: ValidatedPlan) => void;
  dispatchStep: (stepId: string, event: StepEvent) => void;
  setStepAuditSeq: (stepId: string, seq: number) => void;
  skipRemainingSteps: (reason?: string) => void;
  requestCancel: () => void;
  openConfirmModal: (prompt: ConfirmRefundPrompt) => Promise<boolean>;
  resolveConfirmModal: (confirmed: boolean) => void;
  finishExecution: (
    status: PlanExecutionStatus,
    partialSummary: PartialSummary | null,
    clicksSaved: number | null,
  ) => void;
  pushHistory: (entry: HistoryEntry) => void;
  resetExecution: () => void;
}

export const useExecutionStore = create<ExecutionState>((set, get) => ({
  intentId: null,
  planVersion: 1,
  originalText: '',
  summary: '',
  status: 'idle',
  steps: [],
  pendingPlan: null,
  denied: [],
  alternative: null,
  question: null,
  clarifyError: null,
  unsupportedReason: null,
  partialSummary: null,
  clicksSaved: null,
  reviewFirst: false,
  cancelRequested: false,
  confirmModal: null,
  history: [],

  setReviewFirst(val) {
    set({ reviewFirst: val });
  },

  startPlanning(text) {
    set({
      intentId: null,
      planVersion: 1,
      originalText: text,
      summary: text,
      status: 'planning',
      steps: [],
      pendingPlan: null,
      denied: [],
      alternative: null,
      question: null,
      clarifyError: null,
      unsupportedReason: null,
      partialSummary: null,
      cancelRequested: false,
    });
  },

  setClarificationNeeded({ intentId, planVersion, summary, question, originalText }) {
    set((s) => ({
      intentId,
      planVersion,
      originalText: originalText ?? s.originalText,
      summary,
      status: 'awaiting_clarification',
      question,
      clarifyError: null,
      denied: [],
      alternative: null,
      unsupportedReason: null,
    }));
  },

  setClarifyError(msg) {
    set({ clarifyError: msg });
  },

  setDenied({ intentId, planVersion, summary, denied, alternative }) {
    set({
      intentId,
      planVersion,
      summary,
      status: 'denied',
      denied,
      alternative,
      steps: [],
      question: null,
    });
  },

  setUnsupported({ intentId, planVersion, summary, reason }) {
    set({
      intentId,
      planVersion,
      summary,
      status: 'unsupported',
      unsupportedReason: reason,
      steps: [],
      question: null,
      denied: [],
    });
  },

  setExpired(intentId, summary) {
    set({
      intentId,
      summary,
      status: 'expired',
      clarifyError: 'This clarification question expired (10m TTL). Please submit your intent again.',
    });
  },

  setReadyPlan({ intentId, planVersion, summary, plan, awaitApproval }) {
    set({
      intentId,
      planVersion,
      summary,
      status: awaitApproval ? 'awaiting_approval' : 'running',
      pendingPlan: plan,
      steps: plan.steps.map(createInitialStepState),
      denied: [],
      alternative: null,
      question: null,
      clarifyError: null,
      unsupportedReason: null,
      partialSummary: null,
      cancelRequested: false,
    });
  },

  appendReplannedSteps(planVersion, newPlan) {
    set((state) => ({
      planVersion,
      status: 'running',
      steps: [...state.steps, ...newPlan.steps.map(createInitialStepState)],
    }));
  },

  dispatchStep(stepId, event) {
    set((state) => ({
      steps: state.steps.map((s) => (s.step.id === stepId ? transitionStep(s, event) : s)),
    }));
  },

  setStepAuditSeq(stepId, seq) {
    set((state) => ({
      steps: state.steps.map((s) => (s.step.id === stepId ? { ...s, auditSeq: seq } : s)),
    }));
  },

  skipRemainingSteps(reason) {
    set((state) => ({
      steps: state.steps.map((s) => transitionStep(s, { type: 'SKIP', reason })),
    }));
  },

  requestCancel() {
    set({ cancelRequested: true });
  },

  openConfirmModal(prompt) {
    return new Promise<boolean>((resolve) => {
      set({ confirmModal: { prompt, resolve } });
    });
  },

  resolveConfirmModal(confirmed) {
    const curr = get().confirmModal;
    set({ confirmModal: null });
    curr?.resolve(confirmed);
  },

  finishExecution(status, partialSummary, clicksSaved) {
    set({ status, partialSummary, clicksSaved, pendingPlan: null });
  },

  pushHistory(entry) {
    set((state) => {
      const deduped = state.history.filter((h) => h.text !== entry.text);
      return { history: [entry, ...deduped].slice(0, 5) };
    });
  },

  resetExecution() {
    set({
      intentId: null,
      status: 'idle',
      steps: [],
      denied: [],
      alternative: null,
      question: null,
      clarifyError: null,
      unsupportedReason: null,
      partialSummary: null,
      pendingPlan: null,
      cancelRequested: false,
    });
  },
}));
