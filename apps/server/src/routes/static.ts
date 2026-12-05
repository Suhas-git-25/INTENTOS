import type { FastifyInstance } from 'fastify';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = resolve(__dirname, '../../../web/dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export function registerSpaStatic(app: FastifyInstance, config: AppConfig): void {
  if (!config.serveWeb) return;

  const indexPath = resolve(WEB_DIST_DIR, 'index.html');
  if (!existsSync(indexPath)) {
    app.log.warn({ webDistDir: WEB_DIST_DIR }, 'SERVE_WEB enabled but apps/web/dist/index.html not found');
    return;
  }

  const indexHtml = readFileSync(indexPath);

  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply.status(404).send({
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.url} not found`,
        retryable: false,
      });
    }

    const reqPath = (req.url.split('?')[0] ?? '/').replace(/^\/+/, '');
    if (reqPath.startsWith('api/') || reqPath === 'api') {
      return reply.status(404).send({
        code: 'NOT_FOUND',
        message: `API endpoint ${req.url} not found`,
        retryable: false,
      });
    }

    if (reqPath.length > 0) {
      const candidate = resolve(WEB_DIST_DIR, reqPath);
      if (
        candidate.startsWith(WEB_DIST_DIR + sep) &&
        existsSync(candidate) &&
        statSync(candidate).isFile()
      ) {
        const mime = MIME_TYPES[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
        if (reqPath.startsWith('assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return reply.type(mime).send(readFileSync(candidate));
      }
    }

    reply.header('Cache-Control', 'no-cache');
    return reply.type('text/html; charset=utf-8').send(indexHtml);
  });
}
