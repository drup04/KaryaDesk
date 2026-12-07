import React from 'react';
import { getBusinessOverviewData, getExpenses, getInvoices, getOverdueInvoices } from '../services/businessData';
import { getApprovals } from '../services/approvalService';
import { getAuditEvents } from '../services/auditService';
import { calculatePercentageChange, formatRupees, formatLakhs } from '../services/financeCalculations';
import { AppRoute } from '../components/layout/AppShell';

interface OverviewViewProps {
  onNavigate: (route: AppRoute) => void;
  onRunProfitAnalysis: () => void;
  canRunAnalysis: boolean;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  onNavigate,
  onRunProfitAnalysis,
  canRunAnalysis,
}) => {
  const overview = getBusinessOverviewData();
  const hasFinancialRecords = getInvoices().length > 0 || getExpenses().length > 0;
  const overdueInvoices = getOverdueInvoices();
  const pendingApprovals = getApprovals().filter((a) => a.status === 'pending');
  const recentAudit = getAuditEvents().slice(0, 5);

  const { currentPeriod, previousPeriod, profitChangePercent, receivablesAging } = overview;
  const hasPreviousPeriodData = previousPeriod.revenue !== 0 || previousPeriod.totalExpenses !== 0;
  const marginChange = Math.round(
    (currentPeriod.operatingMarginPercent - previousPeriod.operatingMarginPercent) * 10,
  ) / 10;
  const formatChange = (current: number, previous: number) => {
    if (previous === 0) return current === 0 ? '—' : 'New';
    const change = calculatePercentageChange(current, previous);
    return `${change > 0 ? '+' : ''}${change}%`;
  };
  const comparisonRows = [
    { label: 'Operating sales revenue', previous: previousPeriod.revenue, current: currentPeriod.revenue },
    { label: 'Raw materials', previous: previousPeriod.rawMaterials, current: currentPeriod.rawMaterials },
    { label: 'Direct labor', previous: previousPeriod.directLabor, current: currentPeriod.directLabor },
    { label: 'Factory overhead', previous: previousPeriod.factoryOverhead, current: currentPeriod.factoryOverhead },
    { label: 'Administration and sales', previous: previousPeriod.adminSales, current: currentPeriod.adminSales },
    { label: 'Operating profit', previous: previousPeriod.operatingProfit, current: currentPeriod.operatingProfit },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Page Title & Hero Action */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        borderBottom: '1px solid var(--hairline)',
        paddingBottom: '16px',
        flexWrap: 'wrap',
        gap: '12px',
      }}>
        <div>
          <h2 className="display-serif" style={{ fontSize: '24px', fontWeight: 600, color: 'var(--ink)' }}>
            Operating Summary • {currentPeriod.periodName}
          </h2>
          <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '2px' }}>
            Business metrics are calculated from records stored in this workspace.
          </p>
        </div>

        {/* Signature Prompt Jump Button */}
        {canRunAnalysis && hasFinancialRecords && (
          <button
            onClick={onRunProfitAnalysis}
            className="btn-primary"
            style={{ padding: '8px 16px', fontSize: '13px' }}
          >
            <span>Ask Assistant about operating performance</span>
            <span style={{ fontSize: '15px' }}>&rarr;</span>
          </button>
        )}
      </div>

      {!hasFinancialRecords ? (
        <div className="empty-state" role="status">
          <strong>No financial records yet</strong>
          <span>This workspace has no invoices or expenses to summarize.</span>
        </div>
      ) : (
      <>
      <div className="metric-strip" aria-label="Key Business Indicators">
        <div className="metric-cell">
          <div className="metric-label">Revenue (Current period)</div>
          <div className="metric-value">{formatLakhs(currentPeriod.revenue)}</div>
          <div className="metric-subtext">
            <span>{formatRupees(currentPeriod.revenue)}</span>
            <span style={{ color: 'var(--muted)' }}>• {currentPeriod.periodName}</span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Operating Profit</div>
          <div className="metric-value">{formatLakhs(currentPeriod.operatingProfit, 2)}</div>
          <div className="metric-subtext">
            <span style={{
              color: profitChangePercent < 0 ? 'var(--terracotta)' : 'var(--evergreen)',
              fontWeight: 600,
            }}>
              {hasPreviousPeriodData ? `${profitChangePercent > 0 ? '+' : ''}${profitChangePercent}%` : 'No baseline'}
            </span>
            <span style={{ color: 'var(--muted)' }}>
              {hasPreviousPeriodData
                ? `vs previous period (${formatLakhs(previousPeriod.operatingProfit, 2)})`
                : 'No previous period data'}
            </span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Operating Margin</div>
          <div className="metric-value">{currentPeriod.operatingMarginPercent}%</div>
          <div className="metric-subtext">
            <span style={{ color: marginChange < 0 ? 'var(--terracotta)' : 'var(--evergreen)' }}>
              {hasPreviousPeriodData ? `${marginChange > 0 ? '+' : ''}${marginChange} pp` : 'No baseline'}
            </span>
            <span style={{ color: 'var(--muted)' }}>
              {hasPreviousPeriodData
                ? `vs previous period (${previousPeriod.operatingMarginPercent}%)`
                : 'No previous period data'}
            </span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Overdue Receivables</div>
          <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
            {formatLakhs(receivablesAging.totalOverdue)}
          </div>
          <div className="metric-subtext">
            <span style={{ color: 'var(--terracotta)', fontWeight: 600 }}>
              {receivablesAging.overdueCount} invoices overdue
            </span>
            <span>({formatRupees(receivablesAging.totalOverdue)})</span>
          </div>
        </div>
      </div>

      {/* Period Comparison & Baseline Table */}
      <div style={{
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--radius-sm)',
        padding: '20px',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600 }}>Period-Over-Period Financial Variance</h3>
            <p style={{ fontSize: '12px', color: 'var(--muted)' }}>
              Reconciliation comparing current and previous period records.
            </p>
          </div>
          <button onClick={() => onNavigate('/finance')} className="btn-secondary" style={{ fontSize: '12px' }}>
            Open Ledger &rarr;
          </button>
        </div>

        {/* Dense Comparison Table */}
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Account Head</th>
                <th className="num">Previous period</th>
                <th className="num">Current period</th>
                <th className="num">Variance (₹)</th>
                <th className="num">Change (%)</th>
                <th>Operational Impact</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map((row) => {
                const variance = row.current - row.previous;
                return (
                  <tr key={row.label} style={row.label === 'Operating profit'
                    ? { fontWeight: 700, backgroundColor: 'var(--surface-alt)' }
                    : undefined}>
                    <td>{row.label}</td>
                    <td className="num">{formatRupees(row.previous)}</td>
                    <td className="num">{formatRupees(row.current)}</td>
                    <td className="num">{formatRupees(variance)}</td>
                    <td className="num">{formatChange(row.current, row.previous)}</td>
                    <td style={{ fontSize: '12px', color: 'var(--muted)' }}>Calculated from workspace records</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Two Column Section: Needs Attention & Recent Activity */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '20px' }}>
        {/* Needs Attention: Overdue Invoices & Approvals */}
        <div style={{
          backgroundColor: 'var(--surface)',
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--radius-sm)',
          padding: '18px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--terracotta)' }} />
              Needs Attention • Overdue Accounts ({overdueInvoices.length})
            </h3>
            <button onClick={() => onNavigate('/receivables')} className="btn-ghost" style={{ fontSize: '12px' }}>
              View Receivables &rarr;
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {overdueInvoices.length === 0 && (
              <div className="empty-state" role="status">No overdue invoices.</div>
            )}
            {overdueInvoices.map((inv) => (
              <div
                key={inv.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 12px',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--hairline)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: '13px' }}>{inv.customerName}</div>
                  <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                    {inv.invoiceNumber} • Matured {inv.dueDate}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 700, color: 'var(--terracotta)', fontSize: '13px' }}>
                    {formatRupees(inv.balanceDue)}
                  </div>
                  <span className="badge badge-terracotta" style={{ fontSize: '10px', marginTop: '2px' }}>
                    {inv.daysOverdue} Days Overdue
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Pending Approvals summary callout */}
          {pendingApprovals.length > 0 && (
            <div style={{
              marginTop: '14px',
              padding: '10px 12px',
              backgroundColor: 'var(--ochre-subtle)',
              border: '1px solid #ECDAB8',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}>
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ochre-ink)' }}>
                  {pendingApprovals.length} Sensitive Action Awaiting Your Approval
                </div>
                <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                  Actions requested by workspace users are ready for review.
                </div>
              </div>
              <button
                onClick={() => onNavigate('/approvals')}
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '4px 8px' }}
              >
                Review &rarr;
              </button>
            </div>
          )}
        </div>

        {/* Recent Audit Trail */}
        <div style={{
          backgroundColor: 'var(--surface)',
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--radius-sm)',
          padding: '18px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600 }}>Recent Activity & Ledger Events</h3>
            <button onClick={() => onNavigate('/activity')} className="btn-ghost" style={{ fontSize: '12px' }}>
              Full Audit Trail &rarr;
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {recentAudit.length === 0 && (
              <div className="empty-state" role="status">No activity recorded yet.</div>
            )}
            {recentAudit.map((event) => (
              <div
                key={event.id}
                style={{
                  padding: '9px 12px',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--hairline)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{event.action}</span>
                  <span style={{ fontSize: '11px', color: 'var(--muted)' }}>{event.timestamp.split(' ')[1]}</span>
                </div>
                <div style={{ color: 'var(--muted)', marginTop: '2px', fontSize: '11px' }}>
                  {event.details}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
