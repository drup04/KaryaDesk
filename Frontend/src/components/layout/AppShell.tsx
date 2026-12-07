import React, { useState, useEffect } from 'react';
import { BRAND_CONFIG } from '../../config/brand';
import {
  IconOverview,
  IconAssistant,
  IconFinance,
  IconQuotations,
  IconReceivables,
  IconCustomers,
  IconApprovals,
  IconActivity,
} from '../common/Icons';
import { getApprovals } from '../../services/approvalService';
import { getOverdueInvoices } from '../../services/businessData';
import { scheduleWorkspaceSync } from '../../services/remoteWorkspace';
import { SessionUser } from '../../types/auth';
import { canAccessRoute } from '../../services/permissions';

export type AppRoute =
  | '/overview'
  | '/assistant'
  | '/finance'
  | '/sales/quotations'
  | '/receivables'
  | '/customers'
  | '/approvals'
  | '/activity'
  | '/team'
  | '/account'
  | '/settings/privacy'
  | '/terms';

interface AppShellProps {
  currentRoute: AppRoute;
  onRouteChange: (route: AppRoute) => void;
  user: SessionUser;
  onLogout: () => Promise<void>;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  currentRoute,
  onRouteChange,
  user,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [overdueInvoiceCount, setOverdueInvoiceCount] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const refreshApprovalCount = () => {
    const pending = getApprovals().filter((a) => a.status === 'pending');
    setPendingApprovalCount(pending.length);
    setOverdueInvoiceCount(getOverdueInvoices().length);
  };

  useEffect(() => {
    refreshApprovalCount();
    const interval = setInterval(refreshApprovalCount, 2000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleSyncState = (event: Event) => {
      const { status, message } = (event as CustomEvent<{ status: string; message?: string }>).detail;
      setSyncError(status === 'error' ? message ?? 'Workspace could not be saved.' : null);
    };
    window.addEventListener('karyadesk-sync-state', handleSyncState);
    return () => window.removeEventListener('karyadesk-sync-state', handleSyncState);
  }, []);

  const handleSignOut = async () => {
    try {
      await onLogout();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not sign out.');
    }
  };

  const navItems = [
    { route: '/overview' as AppRoute, label: 'Overview', icon: <IconOverview /> },
    { route: '/assistant' as AppRoute, label: 'Operations Assistant', icon: <IconAssistant />, badge: 'Agent' },
    { route: '/finance' as AppRoute, label: 'Finance & Ledger', icon: <IconFinance /> },
    { route: '/sales/quotations' as AppRoute, label: 'Sales & Quotes', icon: <IconQuotations /> },
    { route: '/receivables' as AppRoute, label: 'Receivables', icon: <IconReceivables />, badgeCount: overdueInvoiceCount },
    { route: '/customers' as AppRoute, label: 'Customers', icon: <IconCustomers /> },
    {
      route: '/approvals' as AppRoute,
      label: 'Approvals Queue',
      icon: <IconApprovals />,
      badgeCount: pendingApprovalCount,
      badgeVariant: pendingApprovalCount > 0 ? 'ochre' : 'neutral',
    },
    { route: '/activity' as AppRoute, label: 'Activity & Audit', icon: <IconActivity /> },
    { route: '/team' as AppRoute, label: 'Team Accounts', icon: <IconCustomers /> },
    { route: '/account' as AppRoute, label: 'My Account', icon: <IconActivity /> },
  ];

  const getPageTitle = (route: AppRoute): string => {
    switch (route) {
      case '/overview': return 'Business Overview';
      case '/assistant': return 'Agentic Operations Assistant';
      case '/finance': return 'Financial Ledger & Performance';
      case '/sales/quotations': return 'Sales & Quotation Register';
      case '/receivables': return 'Invoices & Receivables Aging';
      case '/customers': return 'Customer Directory';
      case '/approvals': return 'Human-in-the-Loop Approvals';
      case '/activity': return 'Chronological Audit Log';
      case '/team': return 'Team Accounts & Access';
      case '/account': return 'My Account & Security';
      case '/settings/privacy': return 'Privacy & Data Notice';
      case '/terms': return 'Terms of Prototype Use';
      default: return 'KaryaDesk Operations';
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar Navigation */}
      <aside className={`app-sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        {/* Brand Header */}
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{
              display: 'inline-block',
              width: '10px',
              height: '10px',
              backgroundColor: 'var(--evergreen)',
              borderRadius: '2px',
            }} />
            <h1 style={{ fontSize: '18px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--ink)' }}>
              {BRAND_CONFIG.productName}
            </h1>
          </div>
          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '4px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Operations Dispatch
          </div>
        </div>

        {/* Active Entity Workspace */}
        <div style={{
          padding: '12px 20px',
          backgroundColor: 'var(--surface-alt)',
          borderBottom: '1px solid var(--hairline)',
        }}>
          <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Active Workspace
          </div>
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {BRAND_CONFIG.companyName}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
            Business profile not configured
          </div>
        </div>

        {/* Primary Navigation Links */}
        <nav style={{ flex: 1, padding: '12px 8px', overflowY: 'auto' }} aria-label="Main Navigation">
          <ul style={{ listStyle: 'none' }}>
            {navItems.filter((item) => canAccessRoute(user.role, item.route)).map((item) => {
              const isActive = currentRoute === item.route;
              return (
                <li key={item.route} style={{ marginBottom: '3px' }}>
                  <button
                    onClick={() => {
                      onRouteChange(item.route);
                      setMobileMenuOpen(false);
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: isActive ? 'var(--canvas)' : 'transparent',
                      color: isActive ? 'var(--evergreen-ink)' : 'var(--ink-secondary)',
                      fontWeight: isActive ? 600 : 500,
                      border: isActive ? '1px solid var(--hairline-strong)' : '1px solid transparent',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ color: isActive ? 'var(--evergreen)' : 'var(--muted)' }}>
                        {item.icon}
                      </span>
                      <span style={{ fontSize: '13px' }}>{item.label}</span>
                    </span>

                    {item.badge && (
                      <span className="badge badge-evergreen" style={{ fontSize: '10px', padding: '1px 5px' }}>
                        {item.badge}
                      </span>
                    )}

                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span
                        className={`badge ${item.badgeVariant === 'ochre' ? 'badge-ochre' : 'badge-neutral'}`}
                        style={{ fontSize: '11px', padding: '1px 6px' }}
                      >
                        {item.badgeCount}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Sidebar Footer */}
        <div style={{
          padding: '12px 16px',
          borderTop: '1px solid var(--hairline)',
          backgroundColor: 'var(--surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
            <button
              onClick={() => onRouteChange('/settings/privacy')}
              className="btn-ghost"
              style={{ padding: '2px 4px', fontSize: '11px' }}
            >
              Privacy & Data Info
            </button>
            <button
              onClick={() => onRouteChange('/terms')}
              className="btn-ghost"
              style={{ padding: '2px 4px', fontSize: '11px' }}
            >
              Terms
            </button>
          </div>
          <div style={{ fontSize: '10px', color: 'var(--muted)', textAlign: 'center' }}>
            KaryaDesk v1.0 • MSME Architecture
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="app-main">
        {/* Top Header Bar */}
        <header className="app-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* Mobile menu toggle */}
            <button
              className="btn-secondary"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              style={{ display: 'none', padding: '4px 8px' }}
              aria-label="Toggle navigation menu"
            >
              Menu
            </button>
            <div>
              <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                KaryaDesk / {BRAND_CONFIG.companyName}
              </div>
              <h2 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)' }}>
                {getPageTitle(currentRoute)}
              </h2>
            </div>
          </div>

          <div className="header-utilities">
            {/* Workspace storage indicator */}
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '3px 10px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--hairline)',
              borderRadius: 'var(--radius-sm)',
              fontSize: '11px',
              color: 'var(--muted)',
              fontWeight: 500,
            }}>
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--ochre)' }} />
              {BRAND_CONFIG.demoLabel}
            </div>

            {/* Reporting Period Badge */}
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '3px 9px',
              backgroundColor: 'var(--surface)',
              border: '1px solid var(--hairline-strong)',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              color: 'var(--ink)',
              fontWeight: 500,
            }}>
              Period: {BRAND_CONFIG.reportingPeriod.current}
            </div>

            <button className="btn-ghost" onClick={() => onRouteChange('/account')} title="Open account settings">
              {user.displayName} · {user.role}
            </button>
            <button className="btn-secondary" onClick={() => void handleSignOut()} style={{ fontSize: '12px', padding: '5px 10px' }}>
              Sign out
            </button>
          </div>
        </header>

        {/* Routed View Body */}
        <main className="app-content">
          {actionError && (
            <div role="alert" className="auth-error" style={{ margin: '0 0 16px' }}>
              Could not sign out: {actionError}
            </div>
          )}
          {syncError && (
            <div role="alert" style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              padding: '10px 12px',
              marginBottom: '16px',
              border: '1px solid var(--terracotta)',
              color: 'var(--terracotta-ink)',
              backgroundColor: 'var(--terracotta-subtle)',
              fontSize: '12px',
            }}>
              <span>Workspace changes are not saved to the backend: {syncError}</span>
              {syncError.includes('Reload before saving again') ? (
                <button className="btn-secondary" onClick={() => window.location.reload()}>
                  Reload workspace
                </button>
              ) : (
                <button className="btn-secondary" onClick={scheduleWorkspaceSync}>Retry save</button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>

    </div>
  );
};
