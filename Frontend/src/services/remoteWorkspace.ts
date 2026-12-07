import { ApprovalItem, AuditEvent, Customer, Expense, Invoice, Product, Quotation } from '../types/business';

interface RemoteWorkspace {
  customers: Customer[];
  products: Product[];
  invoices: Invoice[];
  expenses: Expense[];
  quotations: Quotation[];
  approvals: ApprovalItem[];
  auditEvents: AuditEvent[];
}

interface WorkspaceResponse {
  revision: number;
  workspace: RemoteWorkspace;
}

const STORAGE_KEYS: Record<keyof RemoteWorkspace, string> = {
  customers: 'karyadesk_customers',
  products: 'karyadesk_products',
  invoices: 'karyadesk_invoices',
  expenses: 'karyadesk_expenses',
  quotations: 'karyadesk_quotations',
  approvals: 'karyadesk_approvals',
  auditEvents: 'karyadesk_audit_events',
};

let revision = 0;
let pendingSync: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = Promise.resolve();
let syncFailure: Error | null = null;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(payload?.error || `Backend request failed (${response.status}).`);
  }

  return response.json() as Promise<T>;
}

export async function initializeRemoteWorkspace(): Promise<void> {
  const result = await request<WorkspaceResponse>('/bootstrap');
  revision = result.revision;

  for (const [collection, key] of Object.entries(STORAGE_KEYS) as Array<[keyof RemoteWorkspace, string]>) {
    window.localStorage.setItem(key, JSON.stringify(result.workspace[collection]));
  }
  window.dispatchEvent(new Event('karyadesk-workspace-reloaded'));
}

function readLocalWorkspace(): RemoteWorkspace {
  return Object.fromEntries(
    Object.entries(STORAGE_KEYS).map(([collection, key]) => {
      const raw = window.localStorage.getItem(key);
      if (raw === null) {
        throw new Error(`Local workspace collection "${collection}" is missing.`);
      }
      return [collection, JSON.parse(raw)];
    }),
  ) as RemoteWorkspace;
}

async function persistWorkspace(): Promise<void> {
  const result = await request<{ revision: number }>('/workspace', {
    method: 'PUT',
    body: JSON.stringify({ revision, workspace: readLocalWorkspace() }),
  });
  revision = result.revision;
  syncFailure = null;
  window.dispatchEvent(new CustomEvent('karyadesk-sync-state', { detail: { status: 'saved' } }));
}

export function scheduleWorkspaceSync(): void {
  if (typeof window === 'undefined') return;
  if (pendingSync) window.clearTimeout(pendingSync);
  pendingSync = window.setTimeout(() => {
    pendingSync = null;
    syncInFlight = syncInFlight.then(persistWorkspace).catch((error: unknown) => {
      syncFailure = error instanceof Error ? error : new Error('Backend sync failed.');
      window.dispatchEvent(new CustomEvent('karyadesk-sync-state', {
        detail: { status: 'error', message: syncFailure.message },
      }));
    });
  }, 250);
}

