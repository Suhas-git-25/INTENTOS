import type { MouseEvent, ReactNode } from 'react';
import { navigateToPath } from '../utils/nav.js';
import { RoleSwitcher } from './RoleSwitcher.js';

interface TopBarProps {
  clicksSavedSlot?: ReactNode;
  chaosSlot?: ReactNode;
}

export function TopBar({ clicksSavedSlot, chaosSlot }: TopBarProps) {
  const isDevRoute = window.location.pathname === '/dev';

  const handleLink = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    e.preventDefault();
    navigateToPath(path);
  };

  return (
    <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-5">
      <div className="flex items-center gap-3">
        <a
          href="/console"
          onClick={(e) => handleLink(e, '/console')}
          className="flex items-center gap-2 font-semibold text-slate-900"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#4F46E5] text-xs font-bold text-white">
            W
          </span>
          <span>WebIntentOS</span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
            PayOps Console
          </span>
        </a>
        <a
          href="/"
          onClick={(e) => handleLink(e, '/')}
          className="text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          Overview
        </a>
        {isDevRoute ? (
          <a
            href="/console"
            onClick={(e) => handleLink(e, '/console')}
            className="text-xs font-medium text-indigo-600 hover:underline"
          >
            ← Back to Console
          </a>
        ) : (
          <a
            href="/dev"
            onClick={(e) => handleLink(e, '/dev')}
            className="text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            /dev
          </a>
        )}
      </div>
      <div className="flex items-center gap-4">
        {clicksSavedSlot}
        {chaosSlot}
        <RoleSwitcher />
      </div>
    </header>
  );
}
