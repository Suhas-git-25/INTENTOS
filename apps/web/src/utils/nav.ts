export function navigateToPath(path: string): void {
  const target = path.startsWith('/') ? path : `/${path}`;
  if (`${window.location.pathname}${window.location.search}` === target) {
    return;
  }
  window.history.pushState({}, '', target);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function sanitizeNextPath(raw: string | null | undefined, fallback = '/console'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}
