# KaryaDesk

KaryaDesk is a locally hosted business-operations workspace with a React frontend, an Express API, and a SQLite database. This milestone adds individual sign-in, role-based access, persistent accounts, and protected business data.

> **Scope and data warning:** The bundled company, customers, invoices, expenses, quotations, and reporting periods are synthetic demonstration data. This build is intended for secure local evaluation on one PC, not public internet deployment or as a system of record. There is no multi-company isolation, live customer-data onboarding, accounting/banking/GST integration, AI service, or real email/message sending. Quote and reminder workflows remain drafts or internal simulations only.

## Requirements

- Node.js 22.13 or later and npm
- Windows PowerShell for the commands below (run from the repository root unless noted)

## Install and initialize

Install the backend dependencies and create its local environment file:

```powershell
Set-Location .\Backend
npm install
Copy-Item .env.example .env
```

Create the first account from the registration page after starting the application. The first registrant becomes the workspace owner; later self-registered accounts are limited to Viewer access. Passwords must be at least 12 characters. Keep the SQLite database and `.env` private. The `npm run create-owner` CLI remains available for offline setup.

Install frontend dependencies in another terminal:

```powershell
Set-Location .\Frontend
npm install
```

## Run locally

Start the API from the `Backend` folder:

```powershell
Set-Location .\Backend
npm run dev
```

Start Vite from the `Frontend` folder:

```powershell
Set-Location .\Frontend
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) and create an account or sign in. Vite proxies `/api` requests to `http://127.0.0.1:4000`.

The API also exposes:

- `http://127.0.0.1:4000/healthz` — process health
- `http://127.0.0.1:4000/readyz` — SQLite readiness
- `http://127.0.0.1:4000/api/v1/health` — versioned API health

## Accounts and roles

All application APIs except health checks, setup-status, and registration require a signed-in account. Accounts use email/password authentication. Passwords are hashed with Node.js `scrypt`; the database stores only password hashes and hashed opaque session tokens. Browser sessions use an HttpOnly, SameSite=Strict cookie and expire after 12 hours. The first account registered becomes the owner; public registrations after that are Viewer accounts. Owners and admins can provision accounts with other roles from Team Accounts.

| Role | Access |
|---|---|
| `owner` | Full workspace access, account administration, financial workflows, and approval decisions |
| `admin` | Workspace and staff administration, except owner/admin account administration |
| `finance` | Financial workspaces, approval draft edits and decisions, and permitted reminder proposals |
| `sales` | Quotations and proposals; cannot edit existing approval drafts or approve/reject them |
| `viewer` | Read-only business workspaces and personal password management |

Owners and admins can create accounts from **Team Accounts**. New users receive a one-time temporary password that must be changed on first sign-in. Account deactivation revokes that user's sessions. An owner must use the backend CLI for password recovery; other users' passwords can be reset by authorized staff.

To reset a forgotten password, stop the backend and run:

```powershell
Set-Location .\Backend
npm run reset-password
```

This prompts for the account email and a new password in the terminal, then revokes that account's existing sessions. Do not pipe passwords into the command or put them in scripts.

## Data storage and backups

The local database defaults to `Backend/data/karyadesk.sqlite` and is created automatically. SQLite uses WAL mode; keep the database file and its `-wal`/`-shm` files together for live backups. For a simple manual backup, stop the API first, then copy the database file to a private, access-controlled location. Protect backups with operating-system disk encryption.

Workspace edits are persisted to SQLite through the API. Changes use revision checks to avoid silently overwriting a newer workspace. The demo reset API is disabled by default; `ENABLE_DEMO_RESET=true` enables it for controlled development/testing and it restores the synthetic workspace.

## Production build

Build the frontend:

```powershell
Set-Location .\Frontend
npm run build
```

Then start the API in production mode from the backend folder:

```powershell
Set-Location .\Backend
$env:NODE_ENV = 'production'
npm start
```

If `Frontend/dist` exists, the API serves the compiled frontend. Open [http://127.0.0.1:4000](http://127.0.0.1:4000). The default bind address is loopback; keep it that way for local use.

## Configuration

Copy `Backend/.env.example` to `Backend/.env`. The API loads that file when started with the provided npm scripts.

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | Runtime environment |
| `HOST` | `127.0.0.1` | API bind address; keep loopback for local use |
| `PORT` | `4000` | API port |
| `DATABASE_PATH` | `./data/karyadesk.sqlite` | SQLite path, relative to `Backend` when using its npm scripts |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed browser origins |
| `API_RATE_LIMIT` | `120` | General API request limit per minute |
| `COOKIE_SECURE` | `false` | Set `true` only when served over HTTPS |
| `ENABLE_DEMO_RESET` | `false` | Enables the owner-only demo reset route |
| `FRONTEND_DIST` | unset | Optional compiled frontend directory |

Do not bind the API publicly or enable remote access without a dedicated deployment architecture, HTTPS, secure cookie configuration, threat modelling, backup/restore procedures, and security review. This local build is not multi-tenant and should not be treated as production-ready for real company records.

## API overview

Endpoints are versioned under `/api/v1`.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/auth/setup-status` | Check whether the first account is required |
| `POST` | `/auth/register` | Register and start a session (first account is owner; later accounts are viewers) |
| `POST` | `/auth/login`, `/auth/logout` | Start/end a browser session |
| `GET` | `/auth/me` | Read the signed-in account |
| `POST` | `/auth/change-password` | Change password and revoke other sessions |
| `GET`, `POST`, `PATCH` | `/users` | List, create, and update accounts (owner/admin only) |
| `POST` | `/users/:id/reset-password` | Issue a one-time temporary password |
| `GET` | `/bootstrap` | Load workspace data and its current revision |
| `PUT` | `/workspace` | Persist a validated snapshot with concurrency and role checks |
| `GET` | `/overview`, `/finance/summary` | Demo financial summaries |
| `GET` | `/customers`, `/products`, `/invoices`, `/expenses` | Read synthetic business records |
| `GET`, `POST` | `/quotations` | Read/create quotations; totals are calculated by the API |
| `GET`, `POST` | `/approvals` | Read the queue or add pending proposals |
| `PATCH` | `/approvals/:id` | Edit a permitted pending draft |
| `POST` | `/approvals/:id/approve` | Explicitly approve a pending proposal |
| `POST` | `/approvals/:id/reject` | Reject with a reason |
| `POST` | `/approvals/:id/simulate-send` | Record an internal simulation after approval; sends no message |
| `POST` | `/tasks` | Run deterministic analysis over synthetic records |
| `GET` | `/audit-events?limit=100` | Read recent audit events (limit 1–500) |
| `POST` | `/demo/reset` | Restore synthetic seed data; disabled unless explicitly enabled |

## Tests

From the repository root:

```powershell
npm --prefix .\Frontend test
npm --prefix .\Frontend run build
Set-Location .\Backend
npm test
```

Frontend tests cover financial calculations, seeded data, and approval workflow behavior. Backend integration tests cover authentication, temporary-password change, role restrictions, reset gating, finance calculations, quote validation, revision conflicts, approval transitions, and audit behavior.

## Project layout

- `Frontend/` — React 18, TypeScript, Vite, and Vitest
- `Backend/src/app.js` — REST API, authentication, authorization, validation, and business rules
- `Backend/src/database.js` — SQLite schema, seed initialization, account/session persistence
- `Backend/src/security.js` — password hashing, session token generation, and public account serialization
- `Backend/src/create-owner.js` — interactive first-owner setup
- `Backend/src/reset-password.js` — local password recovery CLI
- `Backend/src/app.test.js` — API integration tests
