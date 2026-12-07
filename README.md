# KaryaDesk

KaryaDesk is a locally hosted business-operations workspace with a React frontend, an Express API, and MongoDB Atlas persistence. This milestone adds individual sign-in, role-based access, persistent accounts, and protected business data.

> **Scope and data warning:** The bundled company, customers, invoices, expenses, quotations, and reporting periods are synthetic demonstration data. This build is intended for secure local evaluation on one PC, not public internet deployment or as a system of record. There is no multi-company isolation, accounting/banking/GST integration, or AI service. Quotations can open a prefilled draft in the user's email application, but KaryaDesk does not send or verify email delivery. Accepted quotations create prototype invoices, and payment receipts are recorded manually; these are not accounting-system integrations.

## Requirements

- Node.js 22.13 or later and npm
- Windows PowerShell for the commands below (run from the repository root unless noted)

## Install and initialize

From the repository root, install the root tools and both applications' dependencies, create the backend environment file, and configure the Atlas connection:

```powershell
npm install
Copy-Item .\Backend\.env.example .\Backend\.env
```

Create a MongoDB Atlas cluster and database user, allow your backend host in Atlas Network Access, then set `MONGODB_URI` in `Backend/.env` to the connection string Atlas provides. Keep the URI private; never commit `.env` or paste credentials into source code. The database name defaults to `karyadesk` and can be changed with `MONGODB_DATABASE`.

For a fresh Atlas database, the workspace starts empty. Create the first account from the registration page after starting the application. The first registrant becomes the workspace owner; later self-registered accounts are limited to Viewer access. Passwords must be at least 12 characters. The `npm run create-owner` CLI remains available as an alternative setup method.

To preserve an existing local SQLite workspace and its accounts, stop the old backend and run the one-time migration **before** starting the API against Atlas:

```powershell
Set-Location .\Backend
npm run migrate-sqlite
```

The migration reads `Backend/data/karyadesk.sqlite` and refuses to write if the Atlas destination already contains data. Set `LEGACY_SQLITE_PATH` in `.env` if the source database is elsewhere.

## Run locally

Start the backend and Vite frontend together from the repository root:

```powershell
npm run dev
```

Vite runs at `http://localhost:5173` and proxies API requests to the backend at `http://127.0.0.1:4000`. To run only one side, use either command from the repository root:

```powershell
npm run dev:backend
npm run dev:frontend
```

Open [http://localhost:5173](http://localhost:5173) and create an account or sign in. Vite proxies `/api` requests to `http://127.0.0.1:4000`.

If MongoDB Atlas is unreachable, the API automatically falls back to `Backend/data/karyadesk.sqlite` for local use. This preserves the existing workspace and accounts, but no Atlas data is synchronized while the fallback is active.

The API also exposes:

- `http://127.0.0.1:4000/healthz` — process health
- `http://127.0.0.1:4000/readyz` — MongoDB readiness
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

Owners and admins can create accounts from **Team Accounts**. New users receive a one-time temporary password that must be changed on first sign-in. Accounts can be deactivated or permanently deleted; deletion revokes sessions and is recorded in the audit history. Admins cannot delete owner/admin accounts, users cannot delete their own sign-in, and at least one active owner must remain.

Owners and admins can add customer accounts. Owners, admins, and sales users can create quotations; viewer and finance accounts have read-only quotation access. Publicly registered accounts after the initial owner are viewers and must be assigned an appropriate role by an owner or admin before using these actions.

Owners and admins can create a customer-scoped sign-in from a customer record. The customer uses its email and one-time temporary password on any device, changes the password on first sign-in, and sees only its own account, invoices, and quotations. Customer portal accounts cannot access staff APIs or be converted into staff roles.

Quotation previews can open a prefilled email draft in the default email application. The user must send it and then confirm the sent status in KaryaDesk. Marking a quotation accepted creates a pending invoice using the customer's payment terms. Owners, admins, and finance users can record full or partial receipts against invoices; balances, customer receivables, and current-period cash received are updated.

To reset a forgotten password, stop the backend and run:

```powershell
Set-Location .\Backend
npm run reset-password
```

This prompts for the account email and a new password in the terminal, then revokes that account's existing sessions. Do not pipe passwords into the command or put them in scripts.

## Data storage and backups

The API stores workspace records, account data, sessions, and revision metadata in MongoDB Atlas. New databases are not populated with demo records. Workspace edits use revision checks to avoid silently overwriting newer data. Configure Atlas backups and restrict network access to the backend host; do not expose the database user credentials in frontend code. The demo reset API is disabled by default; `ENABLE_DEMO_RESET=true` enables it for controlled development/testing and it restores the synthetic workspace.

Owners and admins can use **Privacy & Data Info → Clear all workspace records** to delete all business records and approval proposals. This also removes customer portal accounts and revokes their sessions; staff accounts and the remaining audit history are retained. Owners and admins can also delete individual entries in **Activity & Audit** and any approval item, including finalized decisions; each removal is recorded in the audit history. Finance users may delete pending approval proposals only. Deleting a customer, quotation, or invoice cascades to its dependent invoice/quotation, receipts, and pending proposals; the removal is logged, and customer balances/order counts are updated.

## Production build

From the repository root, build the frontend and start the combined production service:

```powershell
npm run build
npm start
```

If `Frontend/dist` exists, the API serves the compiled frontend. Open [http://127.0.0.1:4000](http://127.0.0.1:4000). Without `HOST`, the default bind address is loopback in development and `0.0.0.0` in production.

### One-service Render setup

Create one **Web Service** from the repository with the root directory left blank:

- **Build Command:** `npm install && npm run build`
- **Start Command:** `npm start`

The root `npm install` also installs backend dependencies and the frontend build dependencies. Set these variables in the Render dashboard; do not commit a `.env` file:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `MONGODB_URI` | Your private MongoDB Atlas connection string |
| `MONGODB_DATABASE` | `karyadesk` (or your chosen database name) |
| `CORS_ORIGINS` | `https://karyadesk-5.onrender.com` (include any custom domain origins) |
| `COOKIE_SECURE` | `true` |

Leave `PORT` unset so Render can provide it. The backend serves `Frontend/dist` from the repository root after the build. In production, a failed Atlas connection now stops the service instead of falling back to non-persistent local SQLite. Keep Atlas network access limited to the Render service's outbound IPs where your Render plan supports static egress.

Set `CORS_ORIGINS` to the exact public origin, without a path or trailing slash (for example, `https://karyadesk-5.onrender.com`). Add custom frontend domains as comma-separated origins. The API trusts Render's single proxy hop to read the original HTTPS scheme; credentialed cross-origin requests still require an explicit origin in `CORS_ORIGINS`.

## Configuration

Copy `Backend/.env.example` to `Backend/.env`. The API loads that file when started with the provided npm scripts.

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | Runtime environment |
| `HOST` | `127.0.0.1` (development), `0.0.0.0` (production) | API bind address; explicitly set `0.0.0.0` on Render |
| `PORT` | `4000` | API port |
| `MONGODB_URI` | unset | Private MongoDB Atlas connection string; required to start the API |
| `MONGODB_DATABASE` | `karyadesk` | Atlas database name |
| `LEGACY_SQLITE_PATH` | `./data/karyadesk.sqlite` | Optional SQLite source path for `npm run migrate-sqlite` |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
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
| `DELETE` | `/users/:id` | Delete an account and revoke its sessions (owner/admin only; protected-account rules apply) |
| `POST` | `/users/:id/reset-password` | Issue a one-time temporary password |
| `GET` | `/customer-portal` | Customer-scoped account, invoices, and quotations |
| `GET` | `/bootstrap` | Load workspace data and its current revision |
| `PUT` | `/workspace` | Persist a validated snapshot with concurrency and role checks |
| `POST` | `/workspace/clear` | Owner/admin removal of business data; retains staff accounts and audit history |
| `GET`, `DELETE` | `/audit-events` and `/audit-events/:id` | Read audit history; owner/admin can remove an entry, and the removal is logged |
| `GET` | `/overview`, `/finance/summary` | Demo financial summaries |
| `GET`, `POST` | `/customers` | Read customer records; owner/admin can add customers |
| `POST` | `/customers/:id/portal-access` | Create one customer-scoped sign-in with a temporary password |
| `GET` | `/products`, `/invoices`, `/expenses` | Read synthetic business records |
| `POST`, `DELETE` | `/expenses` | Add or remove a ledger expense |
| `DELETE` | `/customers/:id`, `/products/:id`, `/invoices/:id` | Remove records and dependents with role and audit checks |
| `GET`, `POST` | `/quotations` | Read/create quotations; totals are calculated by the API |
| `DELETE` | `/quotations/:id`, `/approvals/:id` | Remove a quotation with linked records or a pending proposal |
| `POST` | `/quotations/:id/mark-sent` | Record user-confirmed manual email delivery |
| `POST` | `/quotations/:id/accept` | Accept a quotation and create its invoice |
| `POST` | `/invoices/:id/payments` | Record a full or partial payment receipt |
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
- `Backend/src/database.js` — Atlas collections, indexes, seed initialization, account/session persistence
- `Backend/src/migrate-sqlite-to-atlas.js` — one-time local SQLite to Atlas migration
- `Backend/src/security.js` — password hashing, session token generation, and public account serialization
- `Backend/src/create-owner.js` — interactive first-owner setup
- `Backend/src/reset-password.js` — local password recovery CLI
- `Backend/src/app.test.js` — API integration tests
