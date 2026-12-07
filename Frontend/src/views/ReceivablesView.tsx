import React, { FormEvent, useEffect, useState } from 'react';
import { getInvoices, getCustomers, getQuotations } from '../services/businessData';
import { calculateReceivablesAging, formatRupees, formatLakhs } from '../services/financeCalculations';
import { ApprovalItem, Customer, Invoice, InvoiceStatus, Quotation } from '../types/business';
import { AppRoute } from '../components/layout/AppShell';
import { IconClose, IconCheck, IconSearch } from '../components/common/Icons';
import { apiRequest } from '../services/apiClient';
import { initializeRemoteWorkspace } from '../services/remoteWorkspace';
import { ConfirmModal } from '../components/common/ConfirmModal';

interface ReceivablesViewProps {
  onNavigate: (route: AppRoute) => void;
  canCreateProposals: boolean;
  canRecordPayments: boolean;
  canDeleteRecords: boolean;
}

function isInvoiceOverdue(invoice: Invoice): boolean {
  return invoice.status !== 'paid'
    && invoice.balanceDue > 0
    && (invoice.status === 'overdue' || invoice.daysOverdue > 0);
}

export const ReceivablesView: React.FC<ReceivablesViewProps> = ({
  onNavigate,
  canCreateProposals,
  canRecordPayments,
  canDeleteRecords,
}) => {
  const [invoices, setInvoices] = useState(getInvoices());
  const [customers, setCustomers] = useState<Customer[]>(getCustomers());
  const [quotations, setQuotations] = useState<Quotation[]>(getQuotations());
  const aging = calculateReceivablesAging(invoices);
  const [isLoadingRecords, setIsLoadingRecords] = useState(true);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [recordsRefreshKey, setRecordsRefreshKey] = useState(0);

  const [statusFilter, setStatusFilter] = useState<InvoiceStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [activeInvoiceDetail, setActiveInvoiceDetail] = useState<Invoice | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [isPaymentFormOpen, setIsPaymentFormOpen] = useState(false);
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentType, setPaymentType] = useState<'full' | 'partial'>('full');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank_transfer' | 'upi' | 'card' | 'cheque' | 'other'>('bank_transfer');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [isCreatingFollowups, setIsCreatingFollowups] = useState(false);
  const [followupError, setFollowupError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const activeCustomer = activeInvoiceDetail
    ? customers.find((customer) => customer.id === activeInvoiceDetail.customerId)
    : undefined;
  const activeQuotation = activeInvoiceDetail
    ? quotations.find((quotation) => quotation.invoiceId === activeInvoiceDetail.id)
    : undefined;

  useEffect(() => {
    let cancelled = false;
    const loadLatestRecords = async () => {
      setIsLoadingRecords(true);
      setRecordsError(null);
      try {
        const [latestInvoices, latestCustomers, latestQuotations] = await Promise.all([
          apiRequest<Invoice[]>('/invoices'),
          apiRequest<Customer[]>('/customers'),
          apiRequest<Quotation[]>('/quotations'),
        ]);
        if (!cancelled) {
          setInvoices(latestInvoices);
          setCustomers(latestCustomers);
          setQuotations(latestQuotations);
        }
      } catch (error) {
        if (!cancelled) {
          setRecordsError(error instanceof Error ? error.message : 'Receivables data could not be refreshed.');
        }
      } finally {
        if (!cancelled) setIsLoadingRecords(false);
      }
    };

    void loadLatestRecords();
    return () => {
      cancelled = true;
    };
  }, [recordsRefreshKey]);

  const refreshWorkspaceData = async () => {
    setIsLoadingRecords(true);
    try {
      await initializeRemoteWorkspace();
      setInvoices(getInvoices());
      setCustomers(getCustomers());
      setQuotations(getQuotations());
      setRecordsError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Related records could not be refreshed.';
      setRecordsError(`The change was saved, but related data could not be refreshed: ${message}`);
    } finally {
      setIsLoadingRecords(false);
    }
  };

  const handleRecordPayment = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeInvoiceDetail) return;
    setPaymentError(null);
    setIsSavingPayment(true);
    try {
      const result = await apiRequest<{ invoice: Invoice; payment: { amount: number } }>(
        `/invoices/${activeInvoiceDetail.id}/payments`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount: paymentType === 'full' ? activeInvoiceDetail.balanceDue : Number(paymentAmount),
            receivedAt: paymentDate,
            method: paymentMethod,
            reference: paymentReference,
            notes: paymentNotes,
          }),
        },
      );
      setInvoices((current) => current.map((invoice) => invoice.id === result.invoice.id ? result.invoice : invoice));
      setActiveInvoiceDetail(result.invoice);
      setSelectedInvoiceIds((current) => current.filter((id) => id !== result.invoice.id));
      setIsPaymentFormOpen(false);
      setPaymentAmount('');
      setPaymentReference('');
      setPaymentNotes('');
      setSuccessBanner(`Payment of ${formatRupees(result.payment.amount)} recorded for ${result.invoice.invoiceNumber}.`);
      await refreshWorkspaceData();
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : 'Payment could not be recorded.');
    } finally {
      setIsSavingPayment(false);
    }
  };

  const deleteInvoice = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    try {
      const deletedInvoiceId = deleteTarget.id;
      await apiRequest<{ status: string }>(`/invoices/${deletedInvoiceId}`, { method: 'DELETE' });
      setInvoices((current) => current.filter((invoice) => invoice.id !== deletedInvoiceId));
      setSelectedInvoiceIds((current) => current.filter((id) => id !== deletedInvoiceId));
      setActiveInvoiceDetail((current) => current?.id === deletedInvoiceId ? null : current);
      setDeleteTarget(null);
      await refreshWorkspaceData();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Invoice could not be deleted.');
    }
  };

  const filteredInvoices = invoices.filter((inv) => {
    const matchesStatus = statusFilter === 'all'
      || (statusFilter === 'overdue'
        ? isInvoiceOverdue(inv)
        : statusFilter === 'pending'
          ? inv.status !== 'paid' && !isInvoiceOverdue(inv)
          : inv.status === statusFilter);
    const matchesSearch =
      inv.invoiceNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.customerName.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const overdueInvoices = invoices.filter(isInvoiceOverdue);
  const statusFilters: Array<{ id: InvoiceStatus | 'all'; label: string }> = [
    { id: 'all', label: `All (${invoices.length})` },
    { id: 'overdue', label: `Overdue (${overdueInvoices.length})` },
    { id: 'pending', label: 'Within Terms' },
    { id: 'paid', label: 'Paid' },
  ];
  const allOverdueSelected = overdueInvoices.length > 0
    && overdueInvoices.every((invoice) => selectedInvoiceIds.includes(invoice.id));

  const getAgingAccountSummary = (minimumDays: number, maximumDays: number) => {
    const accountBalances = new Map<string, { name: string; balance: number }>();
    invoices.forEach((invoice) => {
      if (!isInvoiceOverdue(invoice) || invoice.balanceDue <= 0) return;
      const daysOverdue = Math.max(1, invoice.daysOverdue);
      if (daysOverdue < minimumDays || daysOverdue > maximumDays) return;
      const customer = customers.find((item) => item.id === invoice.customerId);
      const key = invoice.customerId || invoice.customerName;
      const current = accountBalances.get(key) ?? {
        name: customer?.companyName ?? invoice.customerName,
        balance: 0,
      };
      current.balance += invoice.balanceDue;
      accountBalances.set(key, current);
    });

    const accounts = [...accountBalances.values()].sort((left, right) => right.balance - left.balance);
    if (accounts.length === 0) return 'No outstanding accounts in this range';
    const summary = accounts.slice(0, 2)
      .map((account) => `${account.name} (${formatRupees(account.balance)})`)
      .join(' · ');
    return accounts.length > 2 ? `${summary} · +${accounts.length - 2} more` : summary;
  };

  const handleSelectAllOverdue = () => {
    if (allOverdueSelected) {
      const overdueIds = new Set(overdueInvoices.map((invoice) => invoice.id));
      setSelectedInvoiceIds((current) => current.filter((id) => !overdueIds.has(id)));
    } else {
      setSelectedInvoiceIds(overdueInvoices.map((inv) => inv.id));
    }
  };

  const handleToggleSelect = (id: string) => {
    if (selectedInvoiceIds.includes(id)) {
      setSelectedInvoiceIds(selectedInvoiceIds.filter((item) => item !== id));
    } else {
      setSelectedInvoiceIds([...selectedInvoiceIds, id]);
    }
  };

  const handleCreateDraftsFromSelected = async (invoiceIds: string[] = selectedInvoiceIds) => {
    const targets = invoices.filter((invoice) => invoiceIds.includes(invoice.id)
      && isInvoiceOverdue(invoice) && invoice.balanceDue > 0);
    if (targets.length === 0) {
      setFollowupError('Select at least one overdue invoice with an outstanding balance.');
      return;
    }

    const missingCustomer = targets.find((invoice) => {
      const customer = customers.find((item) => item.id === invoice.customerId);
      const email = customer?.email.trim() ?? '';
      return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    });
    if (missingCustomer) {
      setFollowupError(`A valid customer email is missing for ${missingCustomer.invoiceNumber}. Update the customer record before creating a reminder.`);
      return;
    }

    const draftsToQueue = targets.flatMap((invoice) => {
      const customer = customers.find((item) => item.id === invoice.customerId);
      if (!customer?.email.trim()) return [];
      const contactPerson = customer.contactPerson || 'Accounts team';
      const daysOverdue = Math.max(1, invoice.daysOverdue);
      return [{
        type: 'customer_email' as const,
        title: `Payment Follow-up: Invoice ${invoice.invoiceNumber} (${daysOverdue} days past terms)`,
        rationale: `Invoice ${invoice.invoiceNumber} for ₹${invoice.balanceDue.toLocaleString('en-IN')} matured on ${invoice.dueDate} and remains unpaid.`,
        recipientName: `${contactPerson} (${customer.companyName})`,
        recipientEmail: customer.email.trim(),
        referenceRecord: `${invoice.invoiceNumber} / ${customer.companyName}`,
        amount: invoice.balanceDue,
        draftSubject: `Payment Status Query: Invoice ${invoice.invoiceNumber}`,
        draftBody: `Dear ${contactPerson},\n\nWe are following up on overdue invoice ${invoice.invoiceNumber} for ₹${invoice.balanceDue.toLocaleString('en-IN')}, which fell due on ${invoice.dueDate} (${daysOverdue} days ago).\n\nPlease let us know the payment status.\n\nRegards,\nAccounts Team`,
      }];
    });
    if (draftsToQueue.length !== targets.length) {
      setFollowupError('A linked customer record is missing. Refresh receivables and try again.');
      return;
    }

    setIsCreatingFollowups(true);
    setFollowupError(null);
    try {
      await apiRequest<ApprovalItem[]>('/approvals', {
        method: 'POST',
        body: JSON.stringify(draftsToQueue),
      });
      setSelectedInvoiceIds([]);
      setSuccessBanner(`Queued ${draftsToQueue.length} reminder draft(s) for review. No email was sent.`);
      await refreshWorkspaceData();
      window.setTimeout(() => onNavigate('/approvals'), 1200);
    } catch (error) {
      setFollowupError(error instanceof Error ? error.message : 'Reminder drafts could not be created.');
    } finally {
      setIsCreatingFollowups(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Title & Actions */}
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
            Receivables & Invoice Aging Management
          </h2>
          <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '2px' }}>
            Monitor credit aging, filter overdue balances, and initiate human-gated payment reminder drafts.
          </p>
        </div>

        {canCreateProposals && selectedInvoiceIds.length > 0 && (
          <button
            onClick={() => void handleCreateDraftsFromSelected()}
            disabled={isCreatingFollowups}
            className="btn-primary"
            style={{ padding: '8px 16px', fontSize: '13px' }}
          >
            {isCreatingFollowups
              ? 'Creating reminder drafts…'
              : `Create ${selectedInvoiceIds.length} Follow-up Draft(s) for Approvals →`}
          </button>
        )}
      </div>

      {isLoadingRecords && (
        <p role="status" style={{ color: 'var(--muted)', fontSize: '12px' }}>
          Refreshing invoices, customers, and linked quotations…
        </p>
      )}
      {recordsError && (
        <p role="alert" className="auth-error">
          Latest receivables data could not be loaded: {recordsError}
        </p>
      )}
      {followupError && <p role="alert" className="auth-error">{followupError}</p>}

      {/* Receivables Aging Metric Strip */}
      <div className="metric-strip">
        <div className="metric-cell">
          <div className="metric-label">Total Outstanding Balance</div>
          <div className="metric-value">{formatLakhs(aging.totalOutstanding)}</div>
          <div className="metric-subtext">
            <span>{formatRupees(aging.totalOutstanding)} across all accounts</span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Total Overdue Receivables</div>
          <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
            {formatLakhs(aging.totalOverdue)}
          </div>
          <div className="metric-subtext">
            <span style={{ color: 'var(--terracotta)', fontWeight: 600 }}>
              {aging.overdueCount} invoices past credit period
            </span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Aging: 1 – 30 Days Past Due</div>
          <div className="metric-value">{formatLakhs(aging.brackets.bracket1_30)}</div>
          <div className="metric-subtext">
            <span>{getAgingAccountSummary(1, 30)}</span>
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">Aging: 31 – 60 Days Past Due</div>
          <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
            {formatLakhs(aging.brackets.bracket31_60)}
          </div>
          <div className="metric-subtext">
            <span>{getAgingAccountSummary(31, 60)}</span>
          </div>
        </div>
      </div>

      {/* Success Notification */}
      {successBanner && (
        <div style={{
          padding: '12px 16px',
          backgroundColor: 'var(--evergreen-subtle)',
          border: '1px solid #BCD3C5',
          borderRadius: 'var(--radius-sm)',
          color: 'var(--evergreen-ink)',
          fontSize: '13px',
          fontWeight: 500,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>
          <IconCheck size={16} />
          <span>{successBanner}</span>
        </div>
      )}

      {/* Invoices List with Search and Filters */}
      <div style={{
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--radius-sm)',
        padding: '20px',
      }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '16px',
          flexWrap: 'wrap',
          gap: '12px',
        }}>
          {/* Status Tabs */}
          <div style={{ display: 'flex', gap: '6px' }}>
            {statusFilters.map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={statusFilter === f.id ? 'btn-primary' : 'btn-secondary'}
                style={{ fontSize: '11px', padding: '4px 10px' }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Search bar & Select All Overdue */}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <div style={{ position: 'relative', width: '220px' }}>
              <input
                type="text"
                placeholder="Search invoice or customer..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input-text"
                style={{ fontSize: '12px', paddingLeft: '28px', height: '32px' }}
              />
              <span style={{ position: 'absolute', left: '8px', top: '9px', color: 'var(--muted)' }}>
                <IconSearch size={13} />
              </span>
            </div>

            {canCreateProposals && (
              <button
                onClick={handleSelectAllOverdue}
                disabled={overdueInvoices.length === 0 || isCreatingFollowups}
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '6px 10px' }}
              >
                {allOverdueSelected ? 'Deselect Overdue' : 'Select All Overdue'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setRecordsRefreshKey((current) => current + 1)}
              disabled={isLoadingRecords}
              className="btn-secondary"
              style={{ fontSize: '11px', padding: '6px 10px' }}
            >
              {isLoadingRecords ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Invoices Table */}
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: '36px' }}>Select</th>
                <th>Invoice #</th>
                <th>Customer</th>
                <th>Invoice Date</th>
                <th>Due Date</th>
                <th className="num">Invoice Total</th>
                <th className="num">Balance Due (₹)</th>
                <th>Overdue Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map((inv) => {
                const isSelected = selectedInvoiceIds.includes(inv.id);
                const isOverdue = isInvoiceOverdue(inv);

                return (
                  <tr
                    key={inv.id}
                    style={{
                      backgroundColor: isSelected ? 'var(--ochre-subtle)' : isOverdue ? 'var(--terracotta-subtle)' : 'transparent',
                    }}
                  >
                    <td>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(inv.id)}
                        disabled={!canCreateProposals || !isOverdue || inv.balanceDue <= 0}
                        aria-label={`Select invoice ${inv.invoiceNumber}`}
                      />
                    </td>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.invoiceNumber}</td>
                    <td style={{ fontWeight: 600 }}>{inv.customerName}</td>
                    <td>{inv.invoiceDate}</td>
                    <td>{inv.dueDate}</td>
                    <td className="num">{formatRupees(inv.totalAmount)}</td>
                    <td className="num" style={{ fontWeight: 700, color: isOverdue ? 'var(--terracotta)' : 'var(--ink)' }}>
                      {formatRupees(inv.balanceDue)}
                    </td>
                    <td>
                      {isOverdue ? (
                        <span className="badge badge-terracotta">
                          {Math.max(1, inv.daysOverdue)} Days Overdue
                        </span>
                      ) : inv.status === 'paid' ? (
                        <span className="badge badge-evergreen">
                          Settled in Full
                        </span>
                      ) : (
                        <span className="badge badge-neutral">
                          Within Terms
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        onClick={() => setActiveInvoiceDetail(inv)}
                        className="btn-secondary"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                      >
                        Inspect
                      </button>
                      {canDeleteRecords && (
                        <button type="button" className="btn-ghost"
                          style={{ color: 'var(--terracotta)', fontSize: '11px', padding: '2px 8px' }}
                          onClick={() => { setDeleteError(null); setDeleteTarget(inv); }}>Delete</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!isLoadingRecords && filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '28px 16px' }}>
                    {invoices.length === 0 ? (
                      <>
                        <strong>No invoices yet</strong>
                        <p style={{ color: 'var(--muted)', margin: '6px 0 12px' }}>
                          Invoices appear here when a quotation is accepted in Sales & Quotes.
                        </p>
                        <button className="btn-secondary" onClick={() => onNavigate('/sales/quotations')}>
                          Open Sales & Quotes
                        </button>
                      </>
                    ) : (
                      <span style={{ color: 'var(--muted)' }}>No invoices match this filter or search.</span>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice Detail Drawer */}
      {activeInvoiceDetail && (
        <div className="drawer-panel" role="dialog" aria-labelledby="inv-detail-title">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
            <div>
              <span className={`badge ${isInvoiceOverdue(activeInvoiceDetail) ? 'badge-terracotta' : activeInvoiceDetail.status === 'paid' ? 'badge-evergreen' : 'badge-neutral'}`} style={{ fontSize: '10px' }}>
                {activeInvoiceDetail.status.toUpperCase()}
              </span>
              <h3 id="inv-detail-title" style={{ fontSize: '16px', fontWeight: 600, marginTop: '2px' }}>
                {activeInvoiceDetail.invoiceNumber}
              </h3>
            </div>
            <button onClick={() => setActiveInvoiceDetail(null)} className="btn-ghost" aria-label="Close invoice panel">
              <IconClose size={14} />
            </button>
          </div>

          <div style={{ padding: '20px', flex: 1, overflowY: 'auto' }}>
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Customer</div>
              <div style={{ fontSize: '14px', fontWeight: 600, marginTop: '2px' }}>
                {activeInvoiceDetail.customerName}
              </div>
              {activeCustomer ? (
                <div style={{ color: 'var(--muted)', fontSize: '12px', marginTop: '4px' }}>
                  {activeCustomer.contactPerson} · {activeCustomer.email || 'No email on file'}
                  {activeCustomer.phone ? ` · ${activeCustomer.phone}` : ''}
                  <br />
                  Payment terms: {activeCustomer.paymentTermsDays} days
                </div>
              ) : (
                <p style={{ color: 'var(--muted)', fontSize: '12px', marginTop: '4px' }}>
                  The linked customer record is no longer available.
                </p>
              )}
            </div>

            <div style={{ marginBottom: '16px', padding: '10px', backgroundColor: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Sales & Quotes Link</div>
              {activeQuotation ? (
                <div style={{ fontSize: '12px', marginTop: '4px' }}>
                  <strong>{activeQuotation.quoteNumber}</strong> · {activeQuotation.status.replace('_', ' ')}
                  <br />
                  Quoted total: {formatRupees(activeQuotation.grandTotal)}
                  <button
                    className="btn-ghost"
                    style={{ display: 'block', padding: '4px 0', color: 'var(--evergreen-ink)' }}
                    onClick={() => onNavigate('/sales/quotations')}
                  >
                    Open Sales & Quotes
                  </button>
                </div>
              ) : (
                <p style={{ color: 'var(--muted)', fontSize: '12px', marginTop: '4px' }}>
                  No linked quotation is available for this invoice.
                </p>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Invoice Date</div>
                <div style={{ fontSize: '13px', marginTop: '2px' }}>{activeInvoiceDetail.invoiceDate}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Payment Due Date</div>
                <div style={{ fontSize: '13px', marginTop: '2px', fontWeight: 600, color: isInvoiceOverdue(activeInvoiceDetail) ? 'var(--terracotta)' : 'inherit' }}>
                    {activeInvoiceDetail.dueDate} ({isInvoiceOverdue(activeInvoiceDetail) ? `${Math.max(1, activeInvoiceDetail.daysOverdue)}d overdue` : activeInvoiceDetail.status === 'paid' ? 'Paid' : 'Within terms'})
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '20px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Total Invoiced</div>
                <div style={{ fontSize: '14px', fontWeight: 600, marginTop: '2px' }}>
                  {formatRupees(activeInvoiceDetail.totalAmount)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Outstanding Balance</div>
                <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--terracotta)', marginTop: '2px' }}>
                  {formatRupees(activeInvoiceDetail.balanceDue)}
                </div>
              </div>
            </div>

            {/* Line Items */}
            <div style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Billed Components
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {activeInvoiceDetail.lines.map((l) => (
                  <div key={l.id} style={{ padding: '8px 10px', backgroundColor: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 500 }}>
                      <span>{l.description}</span>
                      <span className="num">{formatRupees(l.amount)}</span>
                    </div>
                    <div style={{ color: 'var(--muted)', fontSize: '11px', marginTop: '2px' }}>
                      Qty: {l.quantity} {l.unit} @ {formatRupees(l.unitPrice)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Payment History ({activeInvoiceDetail.payments?.length ?? 0})
              </div>
              {(activeInvoiceDetail.payments ?? []).length === 0 ? (
                <p style={{ color: 'var(--muted)', fontSize: '12px' }}>No payment receipts recorded for this invoice.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {(activeInvoiceDetail.payments ?? []).map((payment) => (
                    <div key={payment.id} style={{ padding: '8px 10px', backgroundColor: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)', fontSize: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong>{formatRupees(payment.amount)}</strong>
                        <span>{payment.receivedAt}</span>
                      </div>
                      <div style={{ color: 'var(--muted)', marginTop: '2px' }}>
                        {payment.method.replace('_', ' ')}{payment.reference ? ` · ${payment.reference}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '14px 20px', borderTop: '1px solid var(--hairline)', backgroundColor: 'var(--surface-alt)' }}>
            {canRecordPayments && activeInvoiceDetail.balanceDue > 0 && (
              <button
                onClick={() => {
                  setPaymentAmount(String(activeInvoiceDetail.balanceDue));
                  setPaymentType('full');
                  setPaymentDate(new Date().toISOString().slice(0, 10));
                  setPaymentError(null);
                  setIsPaymentFormOpen(true);
                }}
                className="btn-primary"
                style={{ width: '100%', fontSize: '13px' }}
              >
                Record Payment Received
              </button>
            )}
            {canCreateProposals && isInvoiceOverdue(activeInvoiceDetail) && activeInvoiceDetail.balanceDue > 0 && (
              <button
                disabled={isCreatingFollowups}
                onClick={() => {
                  setActiveInvoiceDetail(null);
                  void handleCreateDraftsFromSelected([activeInvoiceDetail.id]);
                }}
                className="btn-primary"
                style={{ width: '100%', fontSize: '13px' }}
              >
                Draft Follow-up Email for this Account &rarr;
              </button>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete invoice and related records?"
        message={`Delete ${deleteTarget?.invoiceNumber ?? 'this invoice'}? Any linked quotation, receipts, and pending follow-up proposals will also be deleted.`}
        warningText={deleteError ?? 'This cannot be undone. The invoice, recorded receipts, and related proposals will be listed in the audit log.'}
        confirmLabel="Delete invoice"
        isDanger
        onConfirm={() => void deleteInvoice()}
        onCancel={() => setDeleteTarget(null)}
      />

      {isPaymentFormOpen && activeInvoiceDetail && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="payment-title"
          onClick={() => !isSavingPayment && setIsPaymentFormOpen(false)}>
          <form className="modal-content" onSubmit={(event) => void handleRecordPayment(event)}
            onClick={(event) => event.stopPropagation()}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
              <h3 id="payment-title" style={{ fontSize: '16px', fontWeight: 600 }}>Record Payment Received</h3>
              <p style={{ marginTop: '4px', fontSize: '12px', color: 'var(--muted)' }}>
                {activeInvoiceDetail.invoiceNumber} · Balance due {formatRupees(activeInvoiceDetail.balanceDue)}
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', padding: '20px' }}>
              {paymentError && <p role="alert" className="auth-error" style={{ gridColumn: '1 / -1' }}>{paymentError}</p>}
              <div style={{ gridColumn: '1 / -1' }}>
                <span style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>Payment amount</span>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                  <button type="button" disabled={isSavingPayment} className={paymentType === 'full' ? 'btn-primary' : 'btn-secondary'}
                    onClick={() => {
                      setPaymentType('full');
                      setPaymentAmount(String(activeInvoiceDetail.balanceDue));
                    }}>
                    Full balance ({formatRupees(activeInvoiceDetail.balanceDue)})
                  </button>
                  <button type="button" disabled={isSavingPayment} className={paymentType === 'partial' ? 'btn-primary' : 'btn-secondary'}
                    onClick={() => {
                      setPaymentType('partial');
                      setPaymentAmount('');
                    }}>
                    Part payment
                  </button>
                </div>
                <label>Amount received<input className="input-text" type="number" min="0.01" step="0.01"
                  max={activeInvoiceDetail.balanceDue} required value={paymentAmount}
                  readOnly={paymentType === 'full'}
                  onChange={(event) => setPaymentAmount(event.target.value)} /></label>
              </div>
              <label>Received date<input className="input-text" type="date" required value={paymentDate}
                onChange={(event) => setPaymentDate(event.target.value)} /></label>
              <label>Payment method<select className="select-field" value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}>
                <option value="bank_transfer">Bank transfer</option>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </select></label>
              <label>Reference (optional)<input className="input-text" maxLength={120} value={paymentReference}
                onChange={(event) => setPaymentReference(event.target.value)} /></label>
              <label style={{ gridColumn: '1 / -1' }}>Notes (optional)<textarea className="textarea-field" maxLength={500}
                value={paymentNotes} onChange={(event) => setPaymentNotes(event.target.value)} rows={2} /></label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 20px', borderTop: '1px solid var(--hairline)', backgroundColor: 'var(--surface-alt)' }}>
              <button type="button" className="btn-secondary" disabled={isSavingPayment}
                onClick={() => setIsPaymentFormOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={isSavingPayment}>
                {isSavingPayment ? 'Recording…' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
