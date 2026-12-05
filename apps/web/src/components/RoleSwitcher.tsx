import type { Role } from '@webintentos/shared';
import { useState } from 'react';
import { useSessionStore } from '../store/sessionStore.js';
import { navigateToPath } from '../utils/nav.js';

export function RoleSwitcher() {
  const { role, user, demoMode, switchRole, logout } = useSessionStore();
  const [switching, setSwitching] = useState(false);

  const handleSwitch = (nextRole: Role) => {
    setSwitching(true);
    void switchRole(nextRole).finally(() => setSwitching(false));
  };

  const handleLogout = () => {
    void logout().then(() => {
      navigateToPath('/login');
    });
  };

  return (
    <div className="flex items-center gap-2.5" data-testid="role-switcher">
      <div className="text-right">
        <div className="text-xs font-medium text-slate-800">{user.name}</div>
        <div className="text-[10px] text-slate-500">
          {user.email ?? user.id} ·{' '}
          <span className="font-semibold uppercase text-indigo-700">{role}</span>
        </div>
      </div>

      {demoMode && (
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
          {(['analyst', 'admin'] as const).map((r) => {
            const active = role === r;
            return (
              <button
                key={r}
                type="button"
                disabled={switching}
                onClick={() => handleSwitch(r)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                  active
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {r}
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        data-testid="logout-btn"
        onClick={handleLogout}
        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
      >
        Sign out
      </button>
    </div>
  );
}
