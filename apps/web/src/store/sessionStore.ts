import type { AuthSessionResponse, Role, User } from '@webintentos/shared';
import { create } from 'zustand';
import { apiFetch, bindAuthClient, roleToUserId } from '../api/client.js';

export interface SessionState {
  user: User;
  role: Role;
  accessToken: string | null;
  authenticated: boolean;
  authChecked: boolean;
  demoMode: boolean;
  nowUtcIso: string | null;
  businessTz: string;
  bootstrapAuth: () => Promise<boolean>;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  loginAsDemo: (userId: 'u_analyst' | 'u_admin') => Promise<void>;
  refreshAccessToken: () => Promise<string | null>;
  logout: () => Promise<void>;
  switchRole: (nextRole: Role) => Promise<void>;
  refreshSession: () => Promise<void>;
}

const DEFAULT_USER: User = {
  id: 'u_analyst',
  email: 'analyst@webintentos.dev',
  name: 'Priya Sharma',
  role: 'analyst',
};

let bootstrapPromise: Promise<boolean> | null = null;
let refreshPromise: Promise<string | null> | null = null;

export const useSessionStore = create<SessionState>((set, get) => ({
  user: DEFAULT_USER,
  role: 'analyst',
  accessToken: null,
  authenticated: false,
  authChecked: false,
  demoMode: false,
  nowUtcIso: null,
  businessTz: 'Asia/Kolkata',

  async bootstrapAuth() {
    if (get().authenticated && get().accessToken) {
      set({ authChecked: true });
      return true;
    }
    if (bootstrapPromise) {
      return bootstrapPromise;
    }
    bootstrapPromise = (async () => {
      const token = await get().refreshAccessToken();
      if (token) {
        try {
          const healthRes = await apiFetch<{ now: string; businessTz: string; demoMode?: boolean }>(
            '/api/health',
          );
          set({
            nowUtcIso: healthRes.now,
            businessTz: healthRes.businessTz,
            demoMode: Boolean(healthRes.demoMode),
          });
        } catch {
          // Ignore non-fatal health metadata error
        }
        set({ authChecked: true });
        return true;
      }
      try {
        const healthRes = await apiFetch<{ now: string; businessTz: string; demoMode?: boolean }>(
          '/api/health',
        );
        set({
          nowUtcIso: healthRes.now,
          businessTz: healthRes.businessTz,
          demoMode: Boolean(healthRes.demoMode),
        });
      } catch {
        // Ignore if server offline
      }
      set({ authChecked: true, authenticated: false });
      return false;
    })().finally(() => {
      bootstrapPromise = null;
    });

    return bootstrapPromise;
  },

  async loginWithPassword(email: string, password: string) {
    const res = await apiFetch<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    set({
      accessToken: res.accessToken,
      user: res.user,
      role: res.user.role,
      demoMode: res.demoMode,
      authenticated: true,
      authChecked: true,
    });
    try {
      const healthRes = await apiFetch<{ now: string; businessTz: string }>('/api/health');
      set({ nowUtcIso: healthRes.now, businessTz: healthRes.businessTz });
    } catch {
      // ignore
    }
  },

  async loginAsDemo(userId: 'u_analyst' | 'u_admin') {
    const res = await apiFetch<AuthSessionResponse>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
    set({
      accessToken: res.accessToken,
      user: res.user,
      role: res.user.role,
      demoMode: res.demoMode,
      authenticated: true,
      authChecked: true,
    });
    try {
      const healthRes = await apiFetch<{ now: string; businessTz: string }>('/api/health');
      set({ nowUtcIso: healthRes.now, businessTz: healthRes.businessTz });
    } catch {
      // ignore
    }
  },

  async refreshAccessToken() {
    if (refreshPromise) {
      return refreshPromise;
    }
    refreshPromise = (async () => {
      try {
        const res = await apiFetch<AuthSessionResponse>('/api/auth/refresh', {
          method: 'POST',
        });
        set({
          accessToken: res.accessToken,
          user: res.user,
          role: res.user.role,
          demoMode: res.demoMode,
          authenticated: true,
          authChecked: true,
        });
        return res.accessToken;
      } catch {
        set({
          accessToken: null,
          authenticated: false,
          authChecked: true,
        });
        return null;
      }
    })().finally(() => {
      refreshPromise = null;
    });

    return refreshPromise;
  },

  async logout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Best-effort server revocation
    }
    set({
      accessToken: null,
      user: DEFAULT_USER,
      role: 'analyst',
      authenticated: false,
      authChecked: true,
    });
  },

  async refreshSession() {
    if (!get().accessToken) {
      await get().bootstrapAuth();
      if (!get().accessToken) return;
    }
    const [meRes, healthRes] = await Promise.all([
      apiFetch<{ user: User }>('/api/me'),
      apiFetch<{ now: string; businessTz: string; demoMode?: boolean }>('/api/health'),
    ]);
    set({
      user: meRes.user,
      role: meRes.user.role,
      authenticated: true,
      authChecked: true,
      nowUtcIso: healthRes.now,
      businessTz: healthRes.businessTz,
      demoMode: Boolean(healthRes.demoMode),
    });
  },

  async switchRole(nextRole: Role) {
    const prevRole = get().role;
    if (prevRole === nextRole) return;
    const nextUserId = roleToUserId(nextRole) as 'u_analyst' | 'u_admin';
    const res = await apiFetch<AuthSessionResponse>('/api/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ userId: nextUserId }),
    });
    set({
      accessToken: res.accessToken,
      user: res.user,
      role: res.user.role,
      demoMode: res.demoMode,
      authenticated: true,
      authChecked: true,
    });
  },
}));

bindAuthClient({
  getAccessToken: () => useSessionStore.getState().accessToken,
  refreshAccessToken: () => useSessionStore.getState().refreshAccessToken(),
  onAuthExpired: () => {
    useSessionStore.setState({
      accessToken: null,
      authenticated: false,
      authChecked: true,
    });
  },
});
