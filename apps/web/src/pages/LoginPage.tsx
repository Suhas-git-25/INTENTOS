import type { AuthProvidersResponse, DemoAccountInfo } from '@webintentos/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch, ApiClientError } from '../api/client.js';
import { useSessionStore } from '../store/sessionStore.js';
import { sanitizeNextPath } from '../utils/nav.js';

interface LoginPageProps {
  onNavigate: (path: string) => void;
  redirectTo?: string;
}

const ROLE_SCOPE: Record<'analyst' | 'admin', string> = {
  analyst: 'read · analyze · export (payment writes denied)',
  admin: 'read · analyze · export · write_payment',
};

export function LoginPage({ onNavigate, redirectTo }: LoginPageProps) {
  const { authenticated, loginWithPassword, loginAsDemo } = useSessionStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountInfo[]>([]);

  const searchNext = new URLSearchParams(window.location.search).get('next');
  const nextPath = sanitizeNextPath(redirectTo ?? searchNext, '/console');

  useEffect(() => {
    if (authenticated) {
      onNavigate(nextPath);
    }
  }, [authenticated, nextPath, onNavigate]);

  useEffect(() => {
    let active = true;
    void apiFetch<AuthProvidersResponse>('/api/auth/providers')
      .then((res) => {
        if (!active) return;
        setDemoMode(res.demoMode);
        setDemoAccounts(res.demoAccounts);
      })
      .catch(() => {
        // Keep form usable even if providers check fails
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await loginWithPassword(email, password);
      onNavigate(nextPath);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSignIn = async (userId: string) => {
    if (userId !== 'u_analyst' && userId !== 'u_admin') return;
    setError(null);
    setSubmitting(true);
    try {
      await loginAsDemo(userId);
      onNavigate(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-2.5 font-semibold text-slate-900"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#4F46E5] text-xs font-bold text-white">
              W
            </span>
            <span>WebIntentOS</span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              PayOps Console
            </span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            ← Back to Overview
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 py-12">
        <div className="grid w-full max-w-4xl grid-cols-1 gap-6 md:grid-cols-12">
          {/* Left Security Posture Card */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-[#0B1220] p-6 text-slate-100 md:col-span-5">
            <div className="space-y-4">
              <span className="inline-block rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                Session &amp; RBAC Security
              </span>
              <h1 className="text-xl font-bold text-white">Sign in to PayOps Console</h1>
              <p className="text-xs leading-relaxed text-slate-300">
                Authentication issues a short-lived signed HS256 JWT access token paired with a
                rotating HTTP-only refresh cookie stored hashed on the server.
              </p>
              <div className="space-y-2.5 pt-2 text-xs text-slate-300">
                <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
                  <div className="font-semibold text-white">Analyst Role</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    Can inspect, analyze failures, and generate/export reports. High-risk payment
                    retries and refunds are blocked with 403 RBAC denial.
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
                  <div className="font-semibold text-white">Admin Role</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    Full access including retry_payment and idempotent issue_refund with confirm
                    modal and SHA-256 audit logging.
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-6 border-t border-slate-800 pt-3 text-[11px] text-slate-400">
              Server enforces RBAC on every planner validation step and mutation endpoint.
            </div>
          </div>

          {/* Right Form Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm md:col-span-7">
            <h2 className="text-lg font-semibold text-slate-900">Account Sign-In</h2>
            <p className="mt-1 text-xs text-slate-500">
              Enter your operator credentials to access {nextPath}.
            </p>

            {error && (
              <div
                role="alert"
                data-testid="login-error"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#DC2626]"
              >
                {error}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Email
                </label>
                <input
                  id="login-email"
                  data-testid="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="analyst@webintentos.dev"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  data-testid="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <button
                type="submit"
                data-testid="login-submit"
                disabled={submitting}
                className="w-full rounded-lg bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? 'Signing in…' : 'Sign In'}
              </button>
            </form>

            {demoMode && demoAccounts.length > 0 && (
              <div className="mt-6 border-t border-slate-200 pt-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Demo Mode · 1-Click Role Sign-In
                  </span>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-[#4F46E5]">
                    DEMO_MODE=true
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {demoAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      data-testid={`demo-login-${acc.id}`}
                      disabled={submitting}
                      onClick={() => void handleDemoSignIn(acc.id)}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 disabled:opacity-60"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">{acc.name}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            acc.role === 'admin'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {acc.role}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-600">{acc.email}</div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        {ROLE_SCOPE[acc.role]}
                      </div>
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-slate-500">
                  Seeded demo passwords:{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-700">
                    Analyst@123
                  </code>{' '}
                  /{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-700">
                    Admin@123
                  </code>
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
