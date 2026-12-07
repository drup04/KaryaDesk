import { AppRoute } from '../components/layout/AppShell';
import { UserRole } from '../types/auth';

const ROUTES_BY_ROLE: Record<UserRole, AppRoute[]> = {
  owner: [
    '/overview', '/assistant', '/finance', '/sales/quotations', '/receivables',
    '/customers', '/approvals', '/activity', '/team', '/account',
    '/settings/privacy', '/terms',
  ],
  admin: [
    '/overview', '/assistant', '/finance', '/sales/quotations', '/receivables',
    '/customers', '/approvals', '/activity', '/team', '/account',
    '/settings/privacy', '/terms',
  ],
  finance: [
    '/overview', '/assistant', '/finance', '/sales/quotations', '/receivables',
    '/customers', '/approvals', '/activity', '/account', '/settings/privacy', '/terms',
  ],
  sales: [
    '/overview', '/assistant', '/sales/quotations', '/receivables',
    '/customers', '/approvals', '/activity', '/account', '/settings/privacy', '/terms',
  ],
  viewer: [
    '/overview', '/finance', '/sales/quotations', '/receivables',
    '/customers', '/activity', '/account', '/settings/privacy', '/terms',
  ],
};

export function canAccessRoute(role: UserRole, route: AppRoute): boolean {
  return ROUTES_BY_ROLE[role].includes(route);
}

export function canManageQuotations(role: UserRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'sales';
}

export function canManageCustomers(role: UserRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canEditApprovalDraft(role: UserRole): boolean {
  return canReviewApprovals(role);
}

export function canReviewApprovals(role: UserRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'finance';
}

export function canCreateProposals(role: UserRole): boolean {
  return role !== 'viewer';
}

