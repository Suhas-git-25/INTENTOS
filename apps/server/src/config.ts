import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const rootEnvPath = resolve(repoRoot, '.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

export type ChaosMode = 'none' | 'gateway_timeout' | 'verify_fail';

export interface AppConfig {
  host: string;
  port: number;
  dbPath: string;
  businessTz: string;
  clarifyTtlMs: number;
  demoMode: boolean;
  geminiApiKey: string;
  geminiModel: string;
  chaosDefault: ChaosMode;
  enableDevEndpoints: boolean;
  planCacheEnabled: boolean;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  isProduction: boolean;
  serveWeb: boolean;
}

const DEFAULT_DEV_JWT_SECRET = 'webintentos-dev-jwt-secret-change-in-production-0001';

function parseChaosMode(raw: string | undefined): ChaosMode {
  if (raw === 'gateway_timeout' || raw === 'verify_fail' || raw === 'none') {
    return raw;
  }
  return 'none';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const demoMode = (env.DEMO_MODE ?? 'true').toLowerCase() === 'true';
  const geminiApiKey = (env.GEMINI_API_KEY ?? '').trim();
  const geminiModel = (env.GEMINI_MODEL ?? '').trim();

  if (!demoMode) {
    const missing: string[] = [];
    if (!geminiApiKey) missing.push('GEMINI_API_KEY');
    if (!geminiModel || geminiModel === '<your-gemini-model>') missing.push('GEMINI_MODEL');
    if (missing.length > 0) {
      throw new Error(
        `Server startup failed: DEMO_MODE=false requires ${missing.join(' and ')} to be configured.`,
      );
    }
  }

  const rawDbPath = env.DB_PATH ?? './data/app.db';
  const dbPath = rawDbPath === ':memory:' ? ':memory:' : resolve(repoRoot, rawDbPath);

  const isProduction = (env.NODE_ENV ?? '').toLowerCase() === 'production';
  const rawJwtSecret = (env.JWT_SECRET ?? '').trim();
  const isPlaceholderSecret =
    rawJwtSecret.length === 0 || rawJwtSecret.startsWith('<replace-with');

  if (isProduction && (isPlaceholderSecret || rawJwtSecret.length < 32)) {
    throw new Error(
      'Server startup failed: NODE_ENV=production requires JWT_SECRET (at least 32 characters).',
    );
  }

  const jwtSecret = isPlaceholderSecret ? DEFAULT_DEV_JWT_SECRET : rawJwtSecret;
  const rawAccessTtl = Number(env.ACCESS_TOKEN_TTL_SEC ?? 900);
  const rawRefreshTtl = Number(env.REFRESH_TOKEN_TTL_SEC ?? 604800);
  const host = (env.HOST ?? '').trim() || (isProduction ? '0.0.0.0' : '127.0.0.1');
  const serveWeb =
    env.SERVE_WEB === 'true' || (isProduction && env.SERVE_WEB !== 'false');

  return {
    host,
    port: Number(env.PORT ?? 8787),
    dbPath,
    businessTz: env.BUSINESS_TZ ?? 'Asia/Kolkata',
    clarifyTtlMs: Number(env.CLARIFY_TTL_MS ?? 600_000),
    demoMode,
    geminiApiKey,
    geminiModel,
    chaosDefault: parseChaosMode(env.CHAOS_DEFAULT),
    enableDevEndpoints: env.ENABLE_DEV_ENDPOINTS === 'true',
    planCacheEnabled: env.PLAN_CACHE !== 'off',
    jwtSecret,
    accessTokenTtlSec: Number.isFinite(rawAccessTtl) && rawAccessTtl > 0 ? rawAccessTtl : 900,
    refreshTokenTtlSec: Number.isFinite(rawRefreshTtl) && rawRefreshTtl > 0 ? rawRefreshTtl : 604800,
    isProduction,
    serveWeb,
  };
}
