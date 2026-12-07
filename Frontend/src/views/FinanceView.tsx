import React, { useState } from 'react';
import { getInvoices, getExpenses } from '../services/businessData';
import { calculateFinancialPeriodSummary, formatRupees, formatLakhs, calculatePercentageChange } from '../services/financeCalculations';
import { Expense, ExpenseCategory } from '../types/business';
import { apiRequest } from '../services/apiClient';
import { initializeRemoteWorkspace } from '../services/remoteWorkspace';
import { ConfirmModal } from '../components/common/ConfirmModal';

export const FinanceView: React.FC<{ canManageRecords: boolean }> = ({ canManageRecords }) => {
  const invoices = getInvoices();
  const [expenses, setExpenses] = useState(getExpenses());
  const hasFinancialRecords = invoices.length > 0 || expenses.length > 0;

  const [selectedPeriod, setSelectedPeriod] = useState<'current' | 'previous'>('current');
  const [selectedCategory, setSelectedCategory] = useState<ExpenseCategory | 'all'>('all');
  const [isExpenseFormOpen, setIsExpenseFormOpen] = useState(false);
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>('raw_materials');
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseVendor, setExpenseVendor] = useState('');
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);

  const currentSummary = calculateFinancialPeriodSummary(invoices, expenses, 'current', 'Current period');
  const previousSummary = calculateFinancialPeriodSummary(invoices, expenses, 'previous', 'Previous period');

  const activeSummary = selectedPeriod === 'current' ? currentSummary : previousSummary;

  const filteredExpenses = expenses.filter((e) => {
    const periodMatch = e.period === selectedPeriod;
    const catMatch = selectedCategory === 'all' || e.category === selectedCategory;
    return periodMatch && catMatch;
  });

  const profitChange = calculatePercentageChange(currentSummary.operatingProfit, previousSummary.operatingProfit);
  const marginChange = Math.round(
    (currentSummary.operatingMarginPercent - previousSummary.operatingMarginPercent) * 10,
  ) / 10;
  const formatChange = (current: number, previous: number) => {
    if (previous === 0) return current === 0 ? '—' : 'New';
    const change = calculatePercentageChange(current, previous);
    return `${change > 0 ? '+' : ''}${change}%`;
  };
  const comparisonRows = [
    { label: 'Operating sales revenue', classification: 'Net billing', previous: previousSummary.revenue, current: currentSummary.revenue },
    { label: 'Raw materials', classification: 'Direct costs', previous: previousSummary.rawMaterials, current: currentSummary.rawMaterials },
    { label: 'Direct labor', classification: 'Operations', previous: previousSummary.directLabor, current: currentSummary.directLabor },
    { label: 'Factory overhead', classification: 'Overhead', previous: previousSummary.factoryOverhead, current: currentSummary.factoryOverhead },
    { label: 'Administration and sales', classification: 'Operating expenses', previous: previousSummary.adminSales, current: currentSummary.adminSales },
    { label: 'Operating profit', classification: 'Revenue less expenses', previous: previousSummary.operatingProfit, current: currentSummary.operatingProfit },
  ];

  const saveExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    setExpenseError(null);
    setExpenseBusy(true);
    try {
      await apiRequest<Expense>('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: expenseCategory,
          description: expenseDescription,
          vendorName: expenseVendor,
          date: expenseDate,
          amount: Number(expenseAmount),
          period: selectedPeriod,
        }),
      });
      await initializeRemoteWorkspace();
      setExpenses(getExpenses());
      setIsExpenseFormOpen(false);
      setExpenseDescription('');
      setExpenseVendor('');
      setExpenseAmount('');
    } catch (error) {
      setExpenseError(error instanceof Error ? error.message : 'Expense could not be added.');
    } finally {
      setExpenseBusy(false);
    }
  };

  const deleteExpense = async () => {
    if (!deleteTarget) return;
    setExpenseError(null);
    setExpenseBusy(true);
    try {
      await apiRequest<{ status: string }>(`/expenses/${deleteTarget.id}`, { method: 'DELETE' });
      await initializeRemoteWorkspace();
      setExpenses(getExpenses());
      setDeleteTarget(null);
    } catch (error) {
      setExpenseError(error instanceof Error ? error.message : 'Expense could not be deleted.');
    } finally {
      setExpenseBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Title & Controls */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderBottom: '1px solid var(--hairline)',
        paddingBottom: '16px',
        flexWrap: 'wrap',
        gap: '12px',
      }}>
        <div>
          <h2 className="display-serif" style={{ fontSize: '24px', fontWeight: 600 }}>
            Financial Performance & Ledger
          </h2>
          <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '2px' }}>
            Financial summaries are calculated from this workspace's invoices and expenses.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {canManageRecords && (
            <button type="button" className="btn-primary" onClick={() => {
              setExpenseError(null);
              setIsExpenseFormOpen(true);
            }}>+ Add Expense</button>
          )}
          {hasFinancialRecords && <div style={{ display: 'flex', backgroundColor: 'var(--surface-alt)', padding: '3px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--hairline)' }}>
            <button
              onClick={() => setSelectedPeriod('current')}
              className={selectedPeriod === 'current' ? 'btn-primary' : 'btn-ghost'}
              style={{ fontSize: '12px', padding: '5px 12px' }}
            >
              Current period
            </button>
            <button
              onClick={() => setSelectedPeriod('previous')}
              className={selectedPeriod === 'previous' ? 'btn-primary' : 'btn-ghost'}
              style={{ fontSize: '12px', padding: '5px 12px' }}
            >
              Previous period
            </button>
          </div>}
        </div>
      </div>

      {!hasFinancialRecords ? (
        <div className="empty-state" role="status">
          <strong>No financial records yet</strong>
          <span>This workspace has no invoices or expenses to summarize.</span>
        </div>
      ) : (
        <>
      {/* Reconciled P&L Summary Strip */}
      <div className="metric-strip">
        <div className="metric-cell">
          <div className="metric-label">Gross Net Revenue</div>
          <div className="metric-value">{formatLakhs(activeSummary.revenue)}</div>
          <div className="metric-subtext">
            <span>{formatRupees(activeSummary.revenue)}</span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Total Operating Expenses</div>
          <div className="metric-value">{formatLakhs(activeSummary.totalExpenses)}</div>
          <div className="metric-subtext">
            <span>{formatRupees(activeSummary.totalExpenses)}</span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Operating Profit (EBIT)</div>
          <div className="metric-value" style={{ color: selectedPeriod === 'current' ? 'var(--terracotta)' : 'var(--evergreen)' }}>
            {formatLakhs(activeSummary.operatingProfit, 2)}
          </div>
          <div className="metric-subtext">
            {selectedPeriod === 'current' ? (
              <span style={{
                color: profitChange < 0 ? 'var(--terracotta)' : 'var(--evergreen)',
                fontWeight: 600,
              }}>
                {previousSummary.operatingProfit === 0
                  ? 'No previous period baseline'
                  : `${profitChange > 0 ? '+' : ''}${profitChange}% vs previous period`}
              </span>
            ) : (
              <span>Prior period baseline</span>
            )}
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Operating Margin</div>
          <div className="metric-value">{activeSummary.operatingMarginPercent}%</div>
          <div className="metric-subtext">
            <span>
              {selectedPeriod === 'current'
                ? previousSummary.revenue === 0
                  ? 'No previous revenue baseline'
                  : `${marginChange > 0 ? '+' : ''}${marginChange} pp vs previous period`
                : 'Previous period'}
            </span>
          </div>
        </div>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          padding: '12px 16px',
          backgroundColor: 'var(--surface)',
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--radius-sm)',
        }}>
          <div>
            <div className="metric-label">Cash Received</div>
            <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
              Receipts recorded against invoices in {activeSummary.periodName.toLowerCase()}
            </div>
          </div>
          <strong className="num">{formatRupees(activeSummary.cashReceived)}</strong>
        </div>
      </div>

      {/* Detailed P&L Breakdown Table */}
      <div style={{
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--radius-sm)',
        padding: '20px',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600 }}>
              Profit & Loss Statement • {activeSummary.periodName}
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--muted)' }}>
              Figures are calculated from records stored in the workspace.
            </p>
          </div>
          <span className="badge badge-evergreen" style={{ fontSize: '11px' }}>
            Calculated from records
          </span>
        </div>

        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>P&L Line Head</th>
                <th>Classification</th>
                <th className="num">Previous period</th>
                <th className="num">Current period</th>
                <th className="num">Variance (₹)</th>
                <th className="num">% Change</th>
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
                    <td>{row.classification}</td>
                    <td className="num">{formatRupees(row.previous)}</td>
                    <td className="num">{formatRupees(row.current)}</td>
                    <td className="num">{formatRupees(variance)}</td>
                    <td className="num">{formatChange(row.current, row.previous)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transaction Level Expense Ledger */}
      <div style={{
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--radius-sm)',
        padding: '20px',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600 }}>
              Transaction Expense Ledger ({filteredExpenses.length} Records)
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--muted)' }}>
              Source disbursements recorded for {activeSummary.periodName}.
            </p>
          </div>

          {/* Category Filter */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'all', label: 'All Categories' },
              { id: 'raw_materials', label: 'Raw Materials' },
              { id: 'direct_labor', label: 'Labor' },
              { id: 'factory_overhead', label: 'Power & Overhead' },
              { id: 'admin_sales', label: 'Admin & SG&A' },
            ].map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id as any)}
                className={selectedCategory === cat.id ? 'btn-primary' : 'btn-secondary'}
                style={{ fontSize: '11px', padding: '4px 10px' }}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Voucher #</th>
                <th>Date</th>
                <th>Category</th>
                <th>Expense Description</th>
                <th>Vendor / Payee</th>
                <th className="num">Disbursed (₹)</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredExpenses.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)' }}>No expenses in this period.</td></tr>
              ) : filteredExpenses.map((exp) => (
                <tr key={exp.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{exp.expenseNumber}</td>
                  <td>{exp.date}</td>
                  <td>
                    <span className={`badge ${
                      exp.category === 'raw_materials'
                        ? 'badge-terracotta'
                        : exp.category === 'direct_labor'
                        ? 'badge-ochre'
                        : 'badge-neutral'
                    }`} style={{ fontSize: '10px' }}>
                      {exp.category.replace('_', ' ')}
                    </span>
                  </td>
                  <td style={{ fontWeight: 500 }}>{exp.categoryLabel}</td>
                  <td style={{ color: 'var(--muted)', fontSize: '12px' }}>{exp.vendorName}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{formatRupees(exp.amount)}</td>
                  <td>{canManageRecords && <button type="button" className="btn-ghost"
                    style={{ color: 'var(--terracotta)', fontSize: '11px' }}
                    onClick={() => setDeleteTarget(exp)}>Delete</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
      {isExpenseFormOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="add-expense-title">
          <form className="modal-content" onSubmit={(event) => void saveExpense(event)}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
              <h3 id="add-expense-title">Add expense</h3>
            </div>
            <div style={{ display: 'grid', gap: '12px', padding: '20px' }}>
              {expenseError && <p role="alert" className="auth-error">{expenseError}</p>}
              <label>Category
                <select className="select-field" value={expenseCategory}
                  onChange={(event) => setExpenseCategory(event.target.value as ExpenseCategory)}>
                  <option value="raw_materials">Raw materials</option>
                  <option value="direct_labor">Direct labor</option>
                  <option value="factory_overhead">Factory overhead</option>
                  <option value="admin_sales">Administration & sales</option>
                </select>
              </label>
              <label>Description<input className="input-text" maxLength={500} required value={expenseDescription}
                onChange={(event) => setExpenseDescription(event.target.value)} /></label>
              <label>Vendor / payee<input className="input-text" maxLength={200} required value={expenseVendor}
                onChange={(event) => setExpenseVendor(event.target.value)} /></label>
              <label>Date<input className="input-text" type="date" required value={expenseDate}
                onChange={(event) => setExpenseDate(event.target.value)} /></label>
              <label>Amount (₹)<input className="input-text" type="number" min="0" step="0.01" required value={expenseAmount}
                onChange={(event) => setExpenseAmount(event.target.value)} /></label>
              <p>Expense will be recorded in the {selectedPeriod} period.</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 20px', borderTop: '1px solid var(--hairline)' }}>
              <button type="button" className="btn-secondary" disabled={expenseBusy} onClick={() => setIsExpenseFormOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={expenseBusy}>{expenseBusy ? 'Saving…' : 'Add expense'}</button>
            </div>
          </form>
        </div>
      )}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete expense?"
        message={`Delete ${deleteTarget?.expenseNumber ?? 'this expense'} from the ledger?`}
        warningText={expenseError ?? 'This cannot be undone. The deletion will be recorded in the audit log.'}
        confirmLabel={expenseBusy ? 'Deleting…' : 'Delete expense'}
        isDanger
        onConfirm={() => void deleteExpense()}
        onCancel={() => !expenseBusy && setDeleteTarget(null)}
      />
    </div>
  );
};
