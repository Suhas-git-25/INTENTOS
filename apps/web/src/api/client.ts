import { AppException, type AppError, type Role } from '@webintentos/shared';

export class ApiClientError extends AppException {
  constructor(statusCode: number, appError: AppError) {
    super(statusCode, appError.code, appError.message, appError.retryable, appError.details);
    this.name = 'ApiClientError';
  }
}

export type ApiFetchImpl = <T>(
  path: string,
  options?: RequestInit & { idempotencyKey?: string },
) => Promise<T>;

let accessTokenGetter: () => string | null = () => null;
let refreshTokenHandler: (() => Promise<string | null>) | null = null;
let authExpiredHandler: (() => void) | null = null;
let customFetchImpl: ApiFetchImpl | null = null;
let inFlightRefresh: Promise<string | null> | null = null;

export function bindAuthClient(handlers: {
  getAccessToken: () => string | null;
  refreshAccessToken: () => Promise<string | null>;
  onAuthExpired: () => void;
}): void {
  accessTokenGetter = handlers.getAccessToken;
  refreshTokenHandler = handlers.refreshAccessToken;
  authExpiredHandler = handlers.onAuthExpired;
}

export function setApiFetchImpl(impl: ApiFetchImpl | null): void {
  customFetchImpl = impl;
}

export function roleToUserId(role: Role): string {
  return role === 'admin' ? 'u_admin' : 'u_analyst';
}

export function getAuthHeaders(): Record<string, string> {
  const token = accessTokenGetter();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function runSingleFlightRefresh(): Promise<string | null> {
  if (!refreshTokenHandler) return null;
  if (!inFlightRefresh) {
    inFlightRefresh = refreshTokenHandler().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

export async function authorizedRawFetch(
  path: string,
  options?: RequestInit & { idempotencyKey?: string },
): Promise<Response> {
  const buildHeaders = (tokenOverride?: string | null): Headers => {
    const headers = new Headers(options?.headers);
    const token = tokenOverride !== undefined ? tokenOverride : accessTokenGetter();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (options?.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (options?.idempotencyKey) {
      headers.set('Idempotency-Key', options.idempotencyKey);
    }
    return headers;
  };

  let res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: buildHeaders(),
  });

  if (res.status === 401 && !path.startsWith('/api/auth/') && refreshTokenHandler) {
    const refreshedToken = await runSingleFlightRefresh();
    if (refreshedToken) {
      res = await fetch(path, {
        ...options,
        credentials: 'same-origin',
        headers: buildHeaders(refreshedToken),
      });
    } else {
      authExpiredHandler?.();
    }
  }

  return res;
}

export async function apiFetch<T>(
  path: string,
  options?: RequestInit & { idempotencyKey?: string },
): Promise<T> {
  if (customFetchImpl) {
    return customFetchImpl<T>(path, options);
  }

  const res = await authorizedRawFetch(path, options);
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const errObj =
      json && typeof json === 'object' && 'code' in json && 'message' in json
        ? (json as AppError)
        : {
            code: res.status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED',
            message: res.statusText || `HTTP ${res.status}`,
            retryable: res.status >= 500,
          };
    throw new ApiClientError(res.status, errObj);
  }

  return json as T;
}
