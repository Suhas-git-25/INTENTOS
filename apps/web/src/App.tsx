import { useEffect, useState } from 'react';
import { Console } from './pages/Console.js';
import { DevConsole } from './pages/DevConsole.js';
import { HeroPage } from './pages/HeroPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { useSessionStore } from './store/sessionStore.js';
import { navigateToPath } from './utils/nav.js';

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const { authenticated, authChecked, bootstrapAuth } = useSessionStore();

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const isProtected = pathname === '/console' || pathname === '/dev';

  useEffect(() => {
    if (isProtected && authChecked && !authenticated) {
      const target = `${pathname}${window.location.search || ''}`;
      navigateToPath(`/login?next=${encodeURIComponent(target)}`);
    }
  }, [isProtected, authChecked, authenticated, pathname]);

  if (pathname === '/login') {
    return <LoginPage onNavigate={navigateToPath} />;
  }

  if (isProtected) {
    if (!authChecked) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-xs font-medium text-slate-600">
          Verifying session…
        </div>
      );
    }
    if (!authenticated) {
      return (
        <LoginPage
          onNavigate={navigateToPath}
          redirectTo={`${pathname}${window.location.search || ''}`}
        />
      );
    }
    return pathname === '/dev' ? <DevConsole /> : <Console />;
  }

  return <HeroPage onNavigate={navigateToPath} />;
}
