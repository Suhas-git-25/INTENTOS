import type {
  DateRangeSpec,
  Merchant,
  PaymentEvent,
  ResolvedRange,
  Transaction,
  TransactionFilters,
  View,
} from '@webintentos/shared';
import { create } from 'zustand';
import { apiFetch } from '../api/client.js';

export interface ActiveFilterState extends TransactionFilters {
  dateRange?: DateRangeSpec;
}

export interface AnalysisGroup {
  cause: string;
  count: number;
  share: number;
  evidenceTxnIds: string[];
  recommendedAction: string;
}

export interface FailureAnalysisResult {
  id: string;
  groups: AnalysisGroup[];
  topCause: string;
  analyzedCount: number;
  skippedIds: string[];
}

export interface StoredAnalysis {
  id: string;
  result: FailureAnalysisResult;
  filtersSnapshot: string;
}

export interface StoredReport {
  reportId: string;
  title: string;
  params: Record<string, unknown>;
  resolvedRange: ResolvedRange;
  generatedAt: string;
  rows: Array<{
    key: string;
    label: string;
    count: number;
    amountPaise: number;
    sharePct: number;
  }>;
  totals: {
    count: number;
    amountPaise: number;
    groupCount: number;
    excludedCount: number;
  };
  filtersSnapshot?: string;
}

export interface CompareResult {
  rows: Transaction[];
  differingFields: string[];
}

export interface AppState {
  view: View;
  filters: ActiveFilterState;
  resolvedRange: ResolvedRange | null;
  transactions: Transaction[];
  merchants: Merchant[];
  loadingTransactions: boolean;
  selectedTxnIds: string[];
  flashedTxnIds: string[];
  drawer: {
    open: boolean;
    id: string | null;
    transaction: Transaction | null;
    events: PaymentEvent[];
    loading: boolean;
  };
  inlinePanel: 'analysis' | 'compare' | null;
  analysis: StoredAnalysis | null;
  compare: CompareResult | null;
  report: StoredReport | null;
  actionError: string | null;

  setView: (view: View) => void;
  setActionError: (msg: string | null) => void;
  loadMerchants: () => Promise<void>;
  applyFilters: (filters: ActiveFilterState) => Promise<Transaction[]>;
  clearFilterKey: (key: keyof ActiveFilterState) => Promise<void>;
  openTransaction: (id: string) => Promise<Transaction>;
  loadRelatedEvents: (id: string) => Promise<PaymentEvent[]>;
  closeDrawer: () => void;
  toggleSelectedTxn: (id: string) => void;
  clearSelectedTxns: () => void;
  setAnalysis: (result: FailureAnalysisResult) => void;
  dismissInlinePanel: () => void;
  setCompare: (result: CompareResult) => void;
  setReport: (report: StoredReport | null) => void;
  flashTransaction: (id: string) => void;
}

export function serializeFilters(filters: ActiveFilterState): string {
  const entries = Object.entries(filters)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(entries));
}

function buildTxnQueryString(filters: ActiveFilterState): string {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.merchantId) params.set('merchantId', filters.merchantId);
  if (filters.minAmountPaise !== undefined) params.set('minAmountPaise', String(filters.minAmountPaise));
  if (filters.maxAmountPaise !== undefined) params.set('maxAmountPaise', String(filters.maxAmountPaise));
  if (filters.failureCode) params.set('failureCode', filters.failureCode);
  if (filters.gateway) params.set('gateway', filters.gateway);
  if (filters.dateRange) {
    if (typeof filters.dateRange === 'string') {
      params.set('dateRange', filters.dateRange);
    } else {
      params.set('from', filters.dateRange.from);
      params.set('to', filters.dateRange.to);
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const useAppStore = create<AppState>((set, get) => ({
  view: 'transactions',
  filters: {},
  resolvedRange: null,
  transactions: [],
  merchants: [],
  loadingTransactions: false,
  selectedTxnIds: [],
  flashedTxnIds: [],
  drawer: {
    open: false,
    id: null,
    transaction: null,
    events: [],
    loading: false,
  },
  inlinePanel: null,
  analysis: null,
  compare: null,
  report: null,
  actionError: null,

  setView(view) {
    set((state) => ({
      view,
      drawer:
        view !== 'transactions' && state.drawer.open
          ? { open: false, id: null, transaction: null, events: [], loading: false }
          : state.drawer,
    }));
  },

  setActionError(msg) {
    set({ actionError: msg });
  },

  async loadMerchants() {
    const res = await apiFetch<{ merchants: Merchant[] }>('/api/merchants');
    set({ merchants: res.merchants });
  },

  async applyFilters(filters) {
    const prevIds = get().transactions.map((t) => t.id).join(',');
    set({ filters, loadingTransactions: true, actionError: null });
    try {
      const qs = buildTxnQueryString(filters);
      const res = await apiFetch<{ transactions: Transaction[]; resolvedRange: ResolvedRange | null }>(
        `/api/transactions${qs}`,
      );
      const nextIds = res.transactions.map((t) => t.id).join(',');
      const idsChanged = prevIds !== nextIds;
      set((state) => ({
        transactions: res.transactions,
        resolvedRange: res.resolvedRange,
        loadingTransactions: false,
        selectedTxnIds: [],
        analysis: idsChanged ? null : state.analysis,
        inlinePanel: idsChanged && state.inlinePanel === 'analysis' ? null : state.inlinePanel,
      }));
      return res.transactions;
    } catch (err) {
      set({
        loadingTransactions: false,
        actionError: err instanceof Error ? err.message : 'Failed to load transactions',
      });
      throw err;
    }
  },

  async clearFilterKey(key) {
    const next = { ...get().filters };
    delete next[key];
    await get().applyFilters(next);
  },

  async openTransaction(id) {
    set({
      drawer: {
        open: true,
        id,
        transaction: null,
        events: [],
        loading: true,
      },
      actionError: null,
    });
    const res = await apiFetch<{ transaction: Transaction }>(`/api/transactions/${encodeURIComponent(id)}`);
    set((state) => ({
      drawer: {
        ...state.drawer,
        open: true,
        id,
        transaction: res.transaction,
        loading: false,
      },
      transactions: state.transactions.map((t) => (t.id === id ? res.transaction : t)),
    }));
    return res.transaction;
  },

  async loadRelatedEvents(id) {
    const res = await apiFetch<{ events: PaymentEvent[] }>(
      `/api/transactions/${encodeURIComponent(id)}/events`,
    );
    set((state) => ({
      drawer: {
        ...state.drawer,
        open: true,
        id,
        events: res.events,
      },
    }));
    return res.events;
  },

  closeDrawer() {
    set({
      drawer: { open: false, id: null, transaction: null, events: [], loading: false },
    });
  },

  toggleSelectedTxn(id) {
    set((state) => {
      const exists = state.selectedTxnIds.includes(id);
      return {
        selectedTxnIds: exists
          ? state.selectedTxnIds.filter((x) => x !== id)
          : [...state.selectedTxnIds, id],
      };
    });
  },

  clearSelectedTxns() {
    set({ selectedTxnIds: [] });
  },

  setAnalysis(result) {
    const filtersSnapshot = serializeFilters(get().filters);
    set({
      analysis: { id: result.id, result, filtersSnapshot },
      inlinePanel: 'analysis',
    });
  },

  dismissInlinePanel() {
    set((state) => ({
      inlinePanel: null,
      analysis: state.inlinePanel === 'analysis' ? null : state.analysis,
    }));
  },

  setCompare(result) {
    set({
      compare: result,
      inlinePanel: 'compare',
    });
  },

  setReport(report) {
    set({ report });
  },

  flashTransaction(id) {
    set((state) => ({
      flashedTxnIds: state.flashedTxnIds.includes(id)
        ? state.flashedTxnIds
        : [...state.flashedTxnIds, id],
    }));
    setTimeout(() => {
      set((state) => ({
        flashedTxnIds: state.flashedTxnIds.filter((x) => x !== id),
      }));
    }, 850);
  },
}));
