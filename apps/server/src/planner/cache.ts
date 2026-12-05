import type { PlannerOutput, Role } from '@webintentos/shared';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_PATH = resolve(__dirname, '../llm/plan-cache.json');

export function normalizeCacheText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sha1Hex(input: string): string {
  return createHash('sha1').update(input).digest('hex');
}

export function initialCacheKey(text: string, role: Role): string {
  return sha1Hex(`${normalizeCacheText(text)}|${role}`);
}

export function clarificationCacheKey(
  originalText: string,
  role: Role,
  answerValue: string,
): string {
  return sha1Hex(
    `${normalizeCacheText(originalText)}|${role}|clar|${normalizeCacheText(answerValue)}`,
  );
}

export type PlanCacheMap = Record<string, PlannerOutput>;

let loadedCache: PlanCacheMap | null = null;

export function loadPlanCache(forceReload = false): PlanCacheMap {
  if (!loadedCache || forceReload) {
    const raw = readFileSync(CACHE_PATH, 'utf8');
    loadedCache = JSON.parse(raw) as PlanCacheMap;
  }
  return loadedCache;
}
