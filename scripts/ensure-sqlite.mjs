import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const serverPkgPath = resolve(process.cwd(), 'apps/server/package.json');

function canOpenSqlite() {
  const req = createRequire(serverPkgPath);
  const Database = req('better-sqlite3');
  const db = new Database(':memory:');
  db.close();
}

try {
  canOpenSqlite();
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.log(`[ensure-sqlite] Native binding missing or ABI mismatch (${msg.split('\n')[0]}); rebuilding better-sqlite3...`);
  execSync('pnpm rebuild better-sqlite3', { stdio: 'inherit' });
  canOpenSqlite();
  console.log('[ensure-sqlite] better-sqlite3 native binding ready.');
}
