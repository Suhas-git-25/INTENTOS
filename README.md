# WebIntentOS — PayOps Console

An intent-native payments-operations web application (**SNH-WD-05**). Users express goals in plain English (`Ctrl/Cmd+K`), and the platform constructs, validates, executes, verifies, and audits the shortest valid workflow directly against real application state.

---

## Live Demo

> **Live App:** [`https://intentos.onrender.com`]([https://intentos.onrender.com](https://intentos-u9vl.onrender.com/)) *(replace with your deployed Render URL if different)*  
> **Demo Recording:** _Add walkthrough video URL here_

*(If hosted on Render's free tier, initial cold start may take ~30–50s while the instance wakes up.)*

### Quick Links
- **Overview (`/`):** Hero landing page explaining the pipeline
- **Sign In (`/login`):** Email/password auth (plus 1-click demo login when `DEMO_MODE=true`)
- **Console (`/console`):** Protected PayOps workspace (`Ctrl/Cmd+K` Intent Bar)
- **Dev Console (`/dev`):** Action runner, chaos controls, and tamper testing (requires `ENABLE_DEV_ENDPOINTS=true`)

### Demo Credentials
| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Analyst** | `analyst@webintentos.dev` | `Analyst@123` | View, filter, root-cause analysis, compare, generate/export reports (`retry_payment` & `issue_refund` blocked with `403`) |
| **Admin** | `admin@webintentos.dev` | `Admin@123` | All Analyst capabilities + payment retries and confirmed idempotent refunds |

### Prompts to Try in the Intent Bar (`Ctrl/Cmd+K`)
1. `Find why today's failed payments over ₹5,000 failed and prepare a report` *(filter → root-cause → report)*
2. `Refund transaction T-1042` *(as **Analyst**: triggers RBAC `DenialCard` + permitted alternative; as **Admin**: triggers high-risk `ConfirmModal`)*
3. `Refund the Acme payment` *(triggers multi-candidate server clarification via `ClarifyCard`)*
4. `Retry the failed payment T-2001` *(switch to **Admin**; enable `gateway_timeout` chaos in `/console?dev=1` to watch 2x backoff recovery)*

---

## App Pages

- **Hero Overview (`/`)** — Platform summary, live workflow examples, and **Get Started** navigation.
- **Authentication (`/login`)** — HS256 JWT access tokens, rotating HTTP-only refresh token cookies (`wi_refresh_token`), `scrypt` password hashing, and optional 1-click demo login when `DEMO_MODE=true`.
- **PayOps Console (`/console`)** — Protected operator workspace with Intent Bar, 640-transaction dataset (`Asia/Kolkata`), root-cause analysis, side-by-side comparison, deterministic reports + CSV/JSON export, live Execution Panel, Confirmation Modal, and tamper-evident SHA-256 Audit Trail.
- **Dev Console (`/dev`)** — Action registry runner, chaos fault-injection controls (`gateway_timeout`, `verify_fail`), and audit tamper verification (gated by `ENABLE_DEV_ENDPOINTS=true`).

---

## Architecture

```mermaid
flowchart LR
  User["Operator Browser"] -->|"1. Sign in (/login)"| Auth["Auth Service (JWT + HTTP-Only Refresh Cookie)"]
  User -->|"2. Intent + Bearer JWT"| Server["Fastify API (:8787)"]
  Server -->|"RBAC & Claims Check"| Planner["Planner + 9-Stage Validator"]
  Planner -->|"DEMO_MODE cache or Gemini JSON"| Server
  Server -->|"Typed Validated Plan"| Web["React + Zustand Executor"]
  Web -->|"Handlers mutate state + REST"| Server
  Web -->|"Per-step verify() predicate"| Web
  Server -->|"audit.append() SHA-256 chain"| SQLite["better-sqlite3 (UTC timestamps)"]
```

### Key Architectural Guarantees
1. **LLM Only Plans:** Gemini outputs strict JSON matching `PlanSchema`; it never touches the database or executes mutations.
2. **Typed Action Registry:** All 10 actions live in `packages/shared/src/registry/` with Zod schemas, RBAC permissions, manual click baselines, and per-step `verify()` predicates.
3. **Zero-Trust Server RBAC:** Every protected API endpoint derives user identity and role strictly from verified `Authorization: Bearer <jwt>` claims backed by SQLite `users`, returning `401` on invalid/forged tokens and `403` when an `analyst` attempts `write_payment` operations (`retry_payment`, `issue_refund`).
4. **Tamper-Evident Audit Chain:** Every intent, plan, validation, step execution, verification, clarification, role change, and auth session event is SHA-256 hash-chained in `audit_events` and verifiable via `/api/audit/verify`.

---

## Tech Stack

- **Monorepo:** `pnpm` workspaces + TypeScript strict mode
- **Shared (`packages/shared`):** Zod schemas, 10-action registry definitions, `Asia/Kolkata` calendar range resolver, report invariants
- **Backend (`apps/server`):** Fastify 5, `better-sqlite3`, `@google/genai`, Luxon, Node `crypto` (HS256 JWT + `scrypt` + SHA-256 chain)
- **Frontend (`apps/web`):** React 18, Vite 6, Zustand, Tailwind CSS
- **Tests (`Vitest`):** Shared, server, and end-to-end client executor + Fastify integration tests

---

## Local Development Quickstart

### Prerequisites
- **Node.js** `22.x` LTS (pinned via `.node-version` for native `better-sqlite3` compatibility)
- **pnpm** `>= 9` (`corepack enable` or `npm install -g pnpm`)

### Setup & Run

```bash
# 1. Install all workspace dependencies
pnpm install

# 2. Configure environment variables
cp .env.example .env

# 3. Seed the deterministic SQLite database (640 transactions + demo users)
pnpm seed

# 4. Start backend (:8787) and frontend (:5173) concurrently
pnpm dev
```

Open **`http://localhost:5173/`** in your browser.

### Verification Commands

```bash
pnpm typecheck                  # Typecheck packages/shared, apps/server, apps/web
pnpm test                       # Run full Vitest suite (17 files, 40 tests)
pnpm build                      # Build production frontend bundle to apps/web/dist/
pnpm exec tsx scripts/rehearse.ts  # Run offline/live intent rehearsal harness
```

---

## Seeded Accounts & RBAC Roles

Running `pnpm seed` creates two operator accounts in SQLite (`users`):

| User ID | Email | Password | Role | Permitted Actions |
|---|---|---|---|---|
| `u_analyst` | `analyst@webintentos.dev` | `Analyst@123` | `analyst` | `read`, `analyze`, `export` (payment retry/refund denied with `403`) |
| `u_admin` | `admin@webintentos.dev` | `Admin@123` | `admin` | `read`, `analyze`, `export`, `write_payment` (`retry_payment`, `issue_refund`) |

- When `DEMO_MODE=true`, `/login` displays 1-click Demo Sign-In cards and the TopBar allows audited demo role switching.
- When `DEMO_MODE=false`, `/api/auth/demo-login` and `/api/auth/demo-switch` return `403 FORBIDDEN`; users must authenticate with email + password and RBAC role boundaries cannot be switched from the UI.

---

## Production Deployment Guide

In production (`NODE_ENV=production`), the Fastify server binds to `0.0.0.0:$PORT` and serves both the `/api/*` endpoints and the built React SPA (`apps/web/dist`) from a **single origin**. Serving both from the same origin keeps `HttpOnly; SameSite=Lax; Path=/api` refresh cookies working seamlessly without cross-origin cookie issues.

### 1. Environment Variables

Configure these variables in your hosting provider (or `.env` on a VM):

| Variable | Required | Default | Production Value / Notes |
|---|---|---|---|
| `NODE_ENV` | Yes | `development` | Set to `production`. Enables `Secure` flag on refresh cookies, defaults `HOST=0.0.0.0`, and enables `SERVE_WEB=true`. |
| `HOST` | No | `127.0.0.1` (dev) / `0.0.0.0` (prod) | Bind address for Fastify. Leave `0.0.0.0` for containers/PaaS. |
| `PORT` | No | `8787` | Listening port (many hosts inject `PORT` automatically). |
| `SERVE_WEB` | No | `false` (dev) / `true` (prod) | Serves `apps/web/dist/` for non-`/api/*` routes. |
| `DB_PATH` | Yes | `./data/app.db` | Path to SQLite file. Point to a **persistent disk/volume** (e.g., `/var/data/app.db`). |
| `BUSINESS_TZ` | No | `Asia/Kolkata` | Business timezone for calendar windows (`today`, `yesterday`, etc.). |
| `JWT_SECRET` | **Yes (Prod)** | dev fallback | **Must be `>= 32` random characters** (`openssl rand -hex 32`). Server refuses to start in production without it. |
| `ACCESS_TOKEN_TTL_SEC` | No | `900` | JWT access token lifetime in seconds (`15` minutes). |
| `REFRESH_TOKEN_TTL_SEC` | No | `604800` | Rotating refresh cookie lifetime in seconds (`7` days). |
| `DEMO_MODE` | Yes | `true` | Set to `false` for live Gemini planning and strict password-only login; set to `true` only if hosting a scripted demo environment. |
| `GEMINI_API_KEY` | If `DEMO_MODE=false` | `""` | Google Gemini API key (required when `DEMO_MODE=false`). |
| `GEMINI_MODEL` | If `DEMO_MODE=false` | `""` | Gemini model name (e.g., `gemini-2.5-flash`). Required when `DEMO_MODE=false`. |
| `PLAN_CACHE` | No | `on` | Set `off` to bypass cached plans and hit Gemini on every request. |
| `ENABLE_DEV_ENDPOINTS` | No | `false` | Keep `false` in production to disable `/api/dev/chaos` and `/api/dev/tamper`. |

### 2. Build & Start (Single Node Service)

```bash
# Install dependencies (devDependencies include Vite, TypeScript, and tsx runtime)
pnpm install --frozen-lockfile

# Verify types and build the frontend bundle into apps/web/dist/
pnpm typecheck
pnpm build

# Initialize / seed the SQLite database at $DB_PATH (required on fresh volume)
pnpm seed

# Start the production server (API + SPA static hosting)
NODE_ENV=production pnpm start
```

> **Daily "Today" Anchor Note:** `pnpm seed` anchors `meta.clock_anchor` and the seeded `"today"` transactions to the current `BUSINESS_TZ` (`Asia/Kolkata`) date. Re-run `pnpm seed` whenever resetting demo data or if your hosted demo needs `"today"` queries aligned to a new calendar date. Note that `pnpm seed` resets transactions, intents, users, and audit logs to a clean deterministic baseline.

### 3. Deploying on Render / Railway / Fly.io

1. **Create a Web Service** connected to your GitHub repository.
2. **Attach a Persistent Disk** (at least `1 GB`) mounted at e.g. `/var/data`, and set `DB_PATH=/var/data/app.db`. *(Without a persistent disk, container restarts wipe SQLite state.)*
3. **Build Command:**
   ```bash
   pnpm install --frozen-lockfile && pnpm build
   ```
4. **Start Command** (on a fresh empty DB, server startup auto-seeds initial users & 640 transactions automatically, or you can run `pnpm seed` explicitly anytime to reset):
   ```bash
   NODE_ENV=production pnpm start
   ```
5. **Health Check Path:** `/api/health` (returns `{ "ok": true, "now": "...", "businessTz": "Asia/Kolkata", "demoMode": ... }`).
6. **Environment Variables:** Set `NODE_ENV=production`, `JWT_SECRET=<32+-char-random-hex>`, `DEMO_MODE=false` (with `GEMINI_API_KEY` + `GEMINI_MODEL`), and `ENABLE_DEV_ENDPOINTS=false`.

### 4. Deploying on a Linux VPS with Nginx + TLS (Recommended for Custom Domains)

Because `NODE_ENV=production` marks the `wi_refresh_token` cookie as `Secure`, your public endpoint **must be served over HTTPS** (e.g., Nginx + Certbot or Caddy, or a PaaS TLS terminator like Render/Railway/Cloudflare).

Example Nginx reverse proxy block forwarding to Fastify on `127.0.0.1:8787`:

```nginx
server {
    listen 443 ssl http2;
    server_name payops.example.com;

    # ssl_certificate / ssl_certificate_key managed by Certbot

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 5. Deployment Troubleshooting

- **Server exits at startup with `JWT_SECRET` error:** When `NODE_ENV=production`, `JWT_SECRET` must be set to at least 32 characters and cannot keep the placeholder from `.env.example`.
- **Login fails with `Invalid email or password` on a fresh deploy:** `pnpm seed` was not run against the mounted `DB_PATH`, so the `users` table is empty.
- **Session disappears immediately on refresh in `NODE_ENV=production`:** `NODE_ENV=production` sets the `Secure` attribute on `wi_refresh_token`. Make sure the site is accessed over `https://` (not plain `http://`), or keep `NODE_ENV=development` for plain local HTTP testing.
- **Planner returns `GEMINI_API_KEY` startup error:** Setting `DEMO_MODE=false` requires both `GEMINI_API_KEY` and `GEMINI_MODEL` to be configured.

---

## Project Structure

```text
WebIntentOS/
├── packages/shared/       # Zod schemas (Plan, Auth, Audit, Reports) & 10-action registry
├── apps/server/           # Fastify API, auth/JWT/refresh service, RBAC, Gemini planner, SQLite
├── apps/web/              # React 18 UI (Hero /, Login /login, Console /console, Dev /dev) & executor
├── scripts/rehearse.ts    # Automated demo/live rehearsal verification script
├── .env.example           # Environment template
└── pnpm-workspace.yaml
```
