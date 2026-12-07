# KaryaDesk — Agentic AI Platform for MSME Business Operations
**Phase 1 Frontend Prototype**

KaryaDesk is an interactive, deterministic business operations console designed for owners, partners, and operations managers of Indian Micro, Small, and Medium Enterprises (MSMEs). 

KaryaDesk provides a workspace for business records, finance, receivables, quotations, and approvals:
1. **Conversational Goal Decomposition**: Stating an operational query (e.g., *"Why did our profit fall this month?"*) triggers a transparent, multi-stage verification plan.
2. **Deterministic Ledger Arithmetic**: Financial metrics reconcile to exact row-level transaction records via pure TypeScript calculation functions—the AI never hallucinates numbers.
3. **Transparent Sourced Evidence**: Every operational finding links directly to the underlying invoice, expense voucher, or customer record.
4. **Mandatory Human-in-the-Loop Approvals**: Sensitive actions (such as customer payment reminder emails) remain non-executable proposals until explicitly reviewed, edited, and approved by the user.
5. **Audited Activity Log**: System actions, calculation checks, human authorizations, rejections, and simulated dispatches are recorded chronologically. Owners and admins can delete individual entries; each removal is itself recorded.

---

## Empty Workspace Behavior

A new MongoDB Atlas workspace starts with no customers, products, invoices, expenses, quotations, approvals, or activity. Financial summaries and assistant evidence are derived from records entered into the workspace. The historical benchmark fixtures are used by tests only and are not loaded into new accounts.

---

## Design System & Craft Floor Commitments

Built in accordance with the Impeccable design system (`DESIGN.md`):
- **Palette**: Mineral canvas (`#F1F0E8`), matte paper surface (`#F8F7F1`), deep green-ink (`#252B27`), hairline divider (`#D5D4CA`), evergreen (`#3D5B4A`), oxidized terracotta (`#A34E38`), and muted ochre (`#A8782D`).
- **Zero Drop Shadows & No Gradients**: Structural depth is achieved strictly through hairlines and tonal shifts.
- **Tabular Numerals**: Enforced Indian numbering notation (`₹6,90,000`, `₹4,20,000`, `₹47.4L`) with tabular glyph alignment.
- **No Icon Packs / No Emojis**: Uses original inline SVG primitives and clear text labels.
- **Workspace Indicator**: The header identifies the MongoDB Atlas-backed live workspace; it does not label the account as a demo.

---

## Application Workspaces & Routes

| Route | Workspace Name | Key Features |
|---|---|---|
| `#/overview` | **Business Overview** | 4-measure aligned summary strip (no cards), period-over-period P&L variance table, overdue accounts list, recent audit events, and 1-click trigger to the signature profit investigation task. |
| `#/assistant` | **Operations Assistant** | Conversational task workspace for profit, receivables, follow-up drafts, and quotations. It analyses current records and shows source evidence; responses are deterministic, not an external AI service. |
| `#/finance` | **Finance & Ledger** | Record-derived P&L, period comparison, and expense ledger with category filters; authorized staff can add or remove expenses. |
| `#/sales/quotations` | **Sales & Quotes** | Quotation register, interactive quote creator with dynamic line items, discount, 18% GST calculation, and printable formal commercial quotation preview (`window.print()`). Owners/admins can delete quotations and their linked invoice/receipts. |
| `#/receivables` | **Receivables** | Receivables aging breakdown (1-30d, 31-60d, 61-90d, 90d+), overdue filtering, search, invoice detail drawer, and multi-select batch draft creator feeding the Approvals Queue. Owners/admins can delete invoices and their linked records. |
| `#/customers` | **Customer Directory** | Customer records, contact details, credit terms, and account drawer with linked invoices and quote history. Owners/admins can provision scoped customer sign-ins and delete a customer with its dependent records. |
| `#/approvals` | **Approvals Queue** | Human-in-the-loop authorization gate. Inspect proposed customer reminder emails, edit draft subject/body inline, explicitly Approve or Reject (with audit reason), and execute gated "Simulate Send". Owners/admins can delete items in any status; finance users can delete pending items. Deletions are recorded in the audit log. |
| `#/activity` | **Activity & Audit** | Chronological log of tasks, calculation verifications, human approvals, rejections, and simulated sends. Owners/admins can delete individual entries; deletions are recorded. |
| `#/team` | **Team Accounts** | Owner/admin account provisioning, role management, deactivation, permanent account deletion, and one-time temporary passwords. |
| `#/account` | **My Account** | Signed-in account details and password change. |
| `#/settings/privacy` | **Privacy Notice** | Describes workspace data storage and includes an owner/admin clear-all action. Business records and customer portal access are removed; staff accounts and remaining audit history are retained. |
| `#/terms` | **Terms of Prototype Use**| Prototype terms and conditions disclaimer. |

---

## Quickstart & Setup Commands

### Prerequisites
- Node.js `v22.13+` and npm
- npm `v9+` or `v10+`

### 1. Install Dependencies
Install the frontend dependencies:
```bash
npm install
```
Install and configure the backend separately; follow the repository-root `README.md`. Create the first owner account from the app's registration page.

### 2. Start the Backend and Frontend
Start the API in one terminal from the `Backend` folder:
```bash
npm run dev
```
Start the Vite server in another terminal from this `Frontend` folder:
```bash
npm run dev
```
Open [http://localhost:5173/](http://localhost:5173/) in your web browser. The frontend bootstraps from the MongoDB Atlas-backed API; configure `MONGODB_URI` and start the API before loading the page.

### 3. Run Automated Test Suite
```bash
npm test
```
Executes 18 unit tests in Vitest covering:
- Deterministic Indian currency formatting (`₹6,90,000`, Lakh formatting).
- Exact percentage calculations (-14.8% profit decline, +18.4% raw materials surge, 14.6% margin).
- Quotation GST calculations (line items, discounts, 18% GST rate, grand totals).
- Receivables aging aggregation (`₹4,20,000` overdue sum).
- Test-fixture reconciliation (fixtures are not loaded into accounts).
- Human approval queue state machine (preventing simulation without prior approval, logging rejections and simulations).

### 4. Build Production Bundle
```bash
npm run build
```
Runs TypeScript type check (`tsc`) followed by Vite production bundling.

---

## Demo Limitations & Safety Boundaries

- **Workspace Data**: New workspaces start empty. Browser changes are synced to the backend and stored in Atlas. The test-only sample fixtures are not loaded into user workspaces.
- **Local Accounts**: Users can register in the app. The first registrant becomes the owner; later public registrations are read-only Viewers. Owners/admins can provision additional roles from Team Accounts. See the repository-root `README.md` for setup and role details.
- **Forgot Password**: The sign-in screen provides role-specific recovery instructions. Staff/customer accounts must ask an owner/admin to issue a temporary password; owner recovery uses the backend `npm run reset-password` CLI. There is no email provider for self-service reset links.
- **No External Integrations**: There is **no connection** to real LLM APIs, SMTP email servers, banking gateways, or live accounting packages (Tally, Zoho).
- **Drafts and Simulations Only**: Quotations are saved as drafts. Approval workflows can record an internal simulated dispatch after approval, but no real email or message leaves this environment.
- **No Public Deployment**: This is a single local workspace with no tenant isolation, real-data onboarding, or complete production operations. The backend binds to loopback by default; do not expose it publicly.
- **Demo Reset**: The reset API is disabled by default and has no ordinary frontend control. It can only be enabled explicitly for controlled development/testing.

---

## Backend API

The Express API is implemented under `Backend/`, with `/api/v1` routes for workspace bootstrap and persistence, ledger summaries, quotations, approvals, task analysis, and audit events. The repository-root `README.md` contains API routes, setup, production build steps, and configuration.
