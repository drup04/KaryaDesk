import React, { useState, useEffect } from 'react';
import { AppShell, AppRoute } from './components/layout/AppShell';
import { OverviewView } from './views/OverviewView';
import { AssistantView } from './views/AssistantView';
import { FinanceView } from './views/FinanceView';
import { QuotationsView } from './views/QuotationsView';
import { ReceivablesView } from './views/ReceivablesView';
import { CustomersView } from './views/CustomersView';
import { ApprovalsView } from './views/ApprovalsView';
import { ActivityView } from './views/ActivityView';
import { PrivacyView } from './views/PrivacyView';
import { TermsView } from './views/TermsView';
import { NotFoundView } from './views/NotFoundView';
import { AccountView } from './views/AccountView';
import { TeamView } from './views/TeamView';
import { CustomerPortalView } from './views/CustomerPortalView';
import { SessionUser } from './types/auth';
import { canAccessRoute, canCreateProposals, canEditApprovalDraft, canManageCustomers, canManageQuotations, canReviewApprovals } from './services/permissions';

const VALID_ROUTES: AppRoute[] = [
  '/overview',
  '/assistant',
  '/finance',
  '/sales/quotations',
  '/receivables',
  '/customers',
  '/approvals',
  '/activity',
  '/team',
  '/account',
  '/settings/privacy',
  '/terms',
];

interface AppProps {
  user: SessionUser;
  onLogout: () => Promise<void>;
}

export const App: React.FC<AppProps> = ({ user, onLogout }) => {
  if (user.customerId) {
    return <CustomerPortalView user={user} onLogout={onLogout} />;
  }

  const parseRouteFromLocation = (): { route: AppRoute; isValid: boolean } => {
    const hash = window.location.hash.replace(/^#/, '');
    const path = hash || window.location.pathname;

    if (!path || path === '/') {
      return { route: '/overview', isValid: true };
    }

    if (VALID_ROUTES.includes(path as AppRoute)) {
      return { route: path as AppRoute, isValid: true };
    }

    return { route: '/overview', isValid: false };
  };

  const [currentRoute, setCurrentRoute] = useState<AppRoute>(() => {
    const { route } = parseRouteFromLocation();
    return route;
  });

  const [isRouteValid, setIsRouteValid] = useState<boolean>(() => {
    const { isValid } = parseRouteFromLocation();
    return isValid;
  });

  const [autoRunAssistantPrompt, setAutoRunAssistantPrompt] = useState(false);

  useEffect(() => {
    const handleLocationChange = () => {
      const { route, isValid } = parseRouteFromLocation();
      setCurrentRoute(route);
      setIsRouteValid(isValid);
    };

    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);

    // Initial check
    if (!window.location.hash && window.location.pathname === '/') {
      window.location.hash = '#/overview';
    }

    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, []);

  const navigateTo = (route: AppRoute) => {
    window.location.hash = `#${route}`;
    setCurrentRoute(route);
    setIsRouteValid(true);
    window.scrollTo(0, 0);
  };

  const handleRunProfitAnalysisFromOverview = () => {
    setAutoRunAssistantPrompt(true);
    navigateTo('/assistant');
  };

  const renderActiveView = () => {
    if (!isRouteValid) {
      return <NotFoundView onNavigate={navigateTo} />;
    }

    switch (currentRoute) {
      case '/overview':
        return (
          <OverviewView
            onNavigate={navigateTo}
            onRunProfitAnalysis={handleRunProfitAnalysisFromOverview}
            canRunAnalysis={user.role !== 'viewer'}
          />
        );
      case '/assistant':
        return (
          <AssistantView
            onNavigate={navigateTo}
            autoRunPrompt={autoRunAssistantPrompt}
          />
        );
      case '/finance':
        return <FinanceView canManageRecords={user.role === 'owner' || user.role === 'admin' || user.role === 'finance'} />;
      case '/sales/quotations':
        return (
          <QuotationsView
            canCreate={canManageQuotations(user.role)}
            canDelete={user.role === 'owner' || user.role === 'admin'}
            canAddCustomer={user.role === 'owner' || user.role === 'admin'}
            onNavigate={navigateTo}
          />
        );
      case '/receivables':
        return (
          <ReceivablesView
            onNavigate={navigateTo}
            canCreateProposals={canCreateProposals(user.role)}
            canRecordPayments={user.role === 'owner' || user.role === 'admin' || user.role === 'finance'}
            canDeleteRecords={user.role === 'owner' || user.role === 'admin'}
          />
        );
      case '/customers':
        return <CustomersView canManage={canManageCustomers(user.role)} />;
      case '/approvals':
        return (
          <ApprovalsView
            canEditDraft={canEditApprovalDraft(user.role)}
            canReview={canReviewApprovals(user.role)}
            canDelete={user.role === 'owner' || user.role === 'admin'}
          />
        );
      case '/activity':
        return <ActivityView canDelete={user.role === 'owner' || user.role === 'admin'} />;
      case '/team':
        return <TeamView currentUser={user} />;
      case '/account':
        return <AccountView user={user} />;
      case '/settings/privacy':
        return <PrivacyView canClearWorkspace={user.role === 'owner' || user.role === 'admin'} />;
      case '/terms':
        return <TermsView />;
      default:
        return <NotFoundView onNavigate={navigateTo} />;
    }
  };

  return (
    <AppShell currentRoute={currentRoute} onRouteChange={navigateTo} user={user} onLogout={onLogout}>
      {!canAccessRoute(user.role, currentRoute) ? (
        <section className="settings-section">
          <h2 className="display-serif" style={{ fontSize: '24px' }}>Access restricted</h2>
          <p>Your account role does not have access to this workspace.</p>
        </section>
      ) : renderActiveView()}
    </AppShell>
  );
};
