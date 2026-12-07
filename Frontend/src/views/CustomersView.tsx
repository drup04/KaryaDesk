import React, { FormEvent, useState } from 'react';
import { getCustomers, getInvoices, getQuotations } from '../services/businessData';
import { formatRupees } from '../services/financeCalculations';
import { Customer } from '../types/business';
import { IconClose, IconSearch } from '../components/common/Icons';
import { apiRequest } from '../services/apiClient';
import { initializeRemoteWorkspace } from '../services/remoteWorkspace';
import { ConfirmModal } from '../components/common/ConfirmModal';

export const CustomersView: React.FC<{ canManage: boolean }> = ({ canManage }) => {
  const [customers, setCustomers] = useState(getCustomers());
  const invoices = getInvoices();
  const quotations = getQuotations();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'watch'>('all');
  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [gstin, setGstin] = useState('');
  const [paymentTermsDays, setPaymentTermsDays] = useState(30);
  const [portalPassword, setPortalPassword] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleCreateCustomer = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setIsSaving(true);
    try {
      await apiRequest<Customer>('/customers', {
        method: 'POST',
        body: JSON.stringify({
          companyName,
          contactPerson,
          email,
          phone,
          city,
          gstin,
          paymentTermsDays,
        }),
      });
      await initializeRemoteWorkspace();
      setCustomers(getCustomers());
      setIsFormOpen(false);
      setCompanyName('');
      setContactPerson('');
      setEmail('');
      setPhone('');
      setCity('');
      setGstin('');
      setPaymentTermsDays(30);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Customer could not be added.');
    } finally {
      setIsSaving(false);
    }
  };

  const createPortalAccess = async (customer: Customer) => {
    setFormError(null);
    setPortalPassword(null);
    try {
      const result = await apiRequest<{ temporaryPassword: string }>(`/customers/${customer.id}/portal-access`, {
        method: 'POST',
        body: '{}',
      });
      setPortalPassword(result.temporaryPassword);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Customer access could not be created.');
    }
  };

  const deleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    try {
      await apiRequest<{ status: string }>(`/customers/${deleteTarget.id}`, { method: 'DELETE' });
      await initializeRemoteWorkspace();
      setCustomers(getCustomers());
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Customer could not be deleted.');
    }
  };

  const filteredCustomers = customers.filter((c) => {
    const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
    const matchesSearch =
      c.companyName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.contactPerson.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.city.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const getCustomerInvoices = (customerId: string) => {
    return invoices.filter((inv) => inv.customerId === customerId);
  };

  const getCustomerQuotations = (customerId: string) => {
    return quotations.filter((q) => q.customerId === customerId);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Title */}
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
            Customer Directory & Accounts Register
          </h2>
          <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '2px' }}>
            Verified Indian OEM & tier-1 engineering component buyers across Pune industrial clusters.
          </p>
        </div>

        {portalPassword && (
          <div className="temporary-password" role="status">
            <strong>Customer sign-in created — temporary password (shown once)</strong>
            <code>{portalPassword}</code>
            <span>Sign in on another device with the customer email. The customer must set a personal password first.</span>
            <button type="button" className="btn-ghost" onClick={() => setPortalPassword(null)}>Dismiss</button>
          </div>
        )}
        {formError && !isFormOpen && <p className="auth-error" role="alert">{formError}</p>}

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          {canManage && (
            <button type="button" className="btn-primary" onClick={() => {
              setFormError(null);
              setIsFormOpen(true);
            }}>
              + Add Customer
            </button>
          )}
          {!canManage && (
            <span style={{ color: 'var(--muted)', fontSize: '11px' }}>
              Customer creation is limited to owners and admins.
            </span>
          )}
          <div style={{ position: 'relative', width: '240px' }}>
            <input
              type="text"
              placeholder="Search company, contact, city..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input-text"
              style={{ fontSize: '12px', paddingLeft: '28px', height: '34px' }}
            />
            <span style={{ position: 'absolute', left: '8px', top: '10px', color: 'var(--muted)' }}>
              <IconSearch size={13} />
            </span>
          </div>
        </div>
      </div>

      {isFormOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="new-customer-title"
          onClick={() => !isSaving && setIsFormOpen(false)}>
          <form className="modal-content" onSubmit={(event) => void handleCreateCustomer(event)}
            onClick={(event) => event.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
              <h3 id="new-customer-title" style={{ fontSize: '16px', fontWeight: 600 }}>Add Customer</h3>
              <button type="button" onClick={() => setIsFormOpen(false)} className="btn-ghost" aria-label="Close customer form">
                <IconClose size={14} />
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', padding: '20px' }}>
              {formError && <p role="alert" className="auth-error" style={{ gridColumn: '1 / -1' }}>{formError}</p>}
              <label>Company name<input className="input-text" maxLength={200} required value={companyName}
                onChange={(event) => setCompanyName(event.target.value)} /></label>
              <label>Contact person<input className="input-text" maxLength={200} required value={contactPerson}
                onChange={(event) => setContactPerson(event.target.value)} /></label>
              <label>Email<input className="input-text" type="email" maxLength={254} required value={email}
                onChange={(event) => setEmail(event.target.value)} /></label>
              <label>Phone<input className="input-text" type="tel" maxLength={50} value={phone}
                onChange={(event) => setPhone(event.target.value)} /></label>
              <label>City / location<input className="input-text" maxLength={200} required value={city}
                onChange={(event) => setCity(event.target.value)} /></label>
              <label>GSTIN (optional)<input className="input-text" maxLength={32} value={gstin}
                onChange={(event) => setGstin(event.target.value)} /></label>
              <label>Payment terms (days)<input className="input-text" type="number" min={0} max={365} required
                value={paymentTermsDays} onChange={(event) => setPaymentTermsDays(Number(event.target.value))} /></label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 20px', borderTop: '1px solid var(--hairline)', backgroundColor: 'var(--surface-alt)' }}>
              <button type="button" className="btn-secondary" disabled={isSaving} onClick={() => setIsFormOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={isSaving}>{isSaving ? 'Adding…' : 'Add Customer'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div style={{ display: 'flex', gap: '6px' }}>
        {[
          { id: 'all', label: `All Accounts (${customers.length})` },
          { id: 'active', label: 'Active Standard Terms' },
          { id: 'watch', label: 'Watch / Credit Overdue' },
        ].map((f) => (
          <button
            key={f.id}
            onClick={() => setStatusFilter(f.id as any)}
            className={statusFilter === f.id ? 'btn-primary' : 'btn-secondary'}
            style={{ fontSize: '11px', padding: '4px 10px' }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Customer Directory Table */}
      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Account Code</th>
              <th>Enterprise Name</th>
              <th>Key Contact Person</th>
              <th>Industrial Hub</th>
              <th>GSTIN</th>
              <th>Credit Terms</th>
              <th className="num">Outstanding Balance (₹)</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredCustomers.map((cust) => (
              <tr key={cust.id}>
                <td style={{ fontWeight: 600, color: 'var(--muted)' }}>{cust.code}</td>
                <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{cust.companyName}</td>
                <td>
                  <div>{cust.contactPerson}</div>
                  <div style={{ fontSize: '11px', color: 'var(--muted)' }}>{cust.email}</div>
                </td>
                <td>{cust.city}</td>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}>{cust.gstin}</td>
                <td>{cust.paymentTermsDays} Days Net</td>
                <td className="num" style={{ fontWeight: 700, color: cust.outstandingBalance > 0 ? 'var(--terracotta)' : 'inherit' }}>
                  {formatRupees(cust.outstandingBalance)}
                </td>
                <td>
                  <span className={`badge ${cust.status === 'watch' ? 'badge-terracotta' : 'badge-evergreen'}`}>
                    {cust.status === 'watch' ? 'Overdue Watch' : 'Standard'}
                  </span>
                </td>
                <td>
                  <div className="team-row-actions">
                    <button
                      onClick={() => setActiveCustomer(cust)}
                      className="btn-secondary"
                      style={{ fontSize: '11px', padding: '3px 8px' }}
                    >
                      View
                    </button>
                    {canManage && (
                      <>
                        <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '3px 8px' }}
                          onClick={() => void createPortalAccess(cust)}>Customer login</button>
                        <button type="button" className="btn-ghost" style={{ fontSize: '11px', padding: '3px 8px', color: 'var(--terracotta)' }}
                          onClick={() => { setDeleteError(null); setDeleteTarget(cust); }}>Delete</button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Customer Detail Drawer */}
      {activeCustomer && (
        <div className="drawer-panel" role="dialog" aria-labelledby="cust-detail-title">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
            <div>
              <span className={`badge ${activeCustomer.status === 'watch' ? 'badge-terracotta' : 'badge-evergreen'}`} style={{ fontSize: '10px' }}>
                {activeCustomer.status.toUpperCase()} ACCOUNT
              </span>
              <h3 id="cust-detail-title" style={{ fontSize: '16px', fontWeight: 600, marginTop: '2px' }}>
                {activeCustomer.companyName}
              </h3>
            </div>
            <button onClick={() => setActiveCustomer(null)} className="btn-ghost" aria-label="Close customer panel">
              <IconClose size={14} />
            </button>
          </div>

          <div style={{ padding: '20px', flex: 1, overflowY: 'auto' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Contact Person</div>
                <div style={{ fontSize: '13px', fontWeight: 600, marginTop: '2px' }}>{activeCustomer.contactPerson}</div>
                <div style={{ fontSize: '11px', color: 'var(--muted)' }}>{activeCustomer.phone}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Location & GSTIN</div>
                <div style={{ fontSize: '13px', marginTop: '2px' }}>{activeCustomer.city}</div>
                <div style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}>{activeCustomer.gstin}</div>
              </div>
            </div>

            <div style={{
              padding: '12px',
              backgroundColor: activeCustomer.outstandingBalance > 0 ? 'var(--terracotta-subtle)' : 'var(--surface-alt)',
              border: '1px solid',
              borderColor: activeCustomer.outstandingBalance > 0 ? '#E8C1B7' : 'var(--hairline)',
              borderRadius: 'var(--radius-sm)',
              marginBottom: '20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Outstanding Balance</div>
                <div style={{ fontSize: '18px', fontWeight: 700, color: activeCustomer.outstandingBalance > 0 ? 'var(--terracotta)' : 'var(--ink)' }}>
                  {formatRupees(activeCustomer.outstandingBalance)}
                </div>
              </div>
              <div>
                <span className="badge badge-neutral">{activeCustomer.paymentTermsDays} Days Terms</span>
              </div>
            </div>

            {/* Linked Invoices */}
            <div style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Linked Invoices ({getCustomerInvoices(activeCustomer.id).length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {getCustomerInvoices(activeCustomer.id).map((inv) => (
                  <div key={inv.id} style={{ padding: '8px 10px', backgroundColor: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>{inv.invoiceNumber}</span>
                      <span className="num" style={{ fontWeight: 600 }}>{formatRupees(inv.totalAmount)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px', color: 'var(--muted)', fontSize: '11px' }}>
                      <span>Due: {inv.dueDate}</span>
                      <span style={{ color: inv.daysOverdue > 0 ? 'var(--terracotta)' : 'inherit' }}>
                        {inv.daysOverdue > 0 ? `${inv.daysOverdue}d overdue (Bal: ${formatRupees(inv.balanceDue)})` : 'Paid / On terms'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Linked Quotations */}
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Quotation History ({getCustomerQuotations(activeCustomer.id).length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {getCustomerQuotations(activeCustomer.id).map((q) => (
                  <div key={q.id} style={{ padding: '8px 10px', backgroundColor: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>{q.quoteNumber}</span>
                      <span className="num">{formatRupees(q.grandTotal)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px', color: 'var(--muted)', fontSize: '11px' }}>
                      <span>Date: {q.createdDate}</span>
                      <span className={`badge ${q.status === 'accepted' ? 'badge-evergreen' : 'badge-neutral'}`} style={{ fontSize: '9px' }}>
                        {q.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete customer and related records?"
        message={`Delete ${deleteTarget?.companyName ?? 'this customer'}? All of its invoices, receipts, quotations, pending proposals, and customer portal sign-in will also be deleted.`}
        warningText={deleteError ?? 'This cannot be undone. Removed records will be listed in the audit log.'}
        confirmLabel="Delete customer"
        isDanger
        onConfirm={() => void deleteCustomer()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
