import React, { useState } from 'react';
import { getQuotations, getCustomers, getProducts } from '../services/businessData';
import { calculateQuotationTotals, formatRupees } from '../services/financeCalculations';
import { Customer, Invoice, Quotation, QuotationStatus } from '../types/business';
import { BRAND_CONFIG } from '../config/brand';
import { IconClose } from '../components/common/Icons';
import { apiRequest } from '../services/apiClient';
import { initializeRemoteWorkspace } from '../services/remoteWorkspace';
import { AppRoute } from '../components/layout/AppShell';
import { ConfirmModal } from '../components/common/ConfirmModal';

interface QuotationsViewProps {
  canCreate: boolean;
  canDelete: boolean;
  canAddCustomer: boolean;
  onNavigate: (route: AppRoute) => void;
}

export const QuotationsView: React.FC<QuotationsViewProps> = ({
  canCreate,
  canDelete,
  canAddCustomer,
  onNavigate,
}) => {
  const [quotations, setQuotations] = useState<Quotation[]>(getQuotations());
  const [customers, setCustomers] = useState<Customer[]>(getCustomers());
  const products = getProducts();

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [previewQuote, setPreviewQuote] = useState<Quotation | null>(null);
  const [statusFilter, setStatusFilter] = useState<QuotationStatus | 'all'>('all');
  const [isSaving, setIsSaving] = useState(false);
  const [previewMessage, setPreviewMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Quotation | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Form State
  const [selectedCustomerId, setSelectedCustomerId] = useState(customers[0]?.id || '');
  const [validDays, setValidDays] = useState(30);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [gstRate, setGstRate] = useState(BRAND_CONFIG.defaultGstRate);
  const [notes, setNotes] = useState('Payment terms: 30 days from dispatch. Delivery at customer factory gate.');
  const [formLines, setFormLines] = useState<Array<{ productId: string; description: string; quantity: number; unitPrice: number }>>([
    { productId: products[0]?.id || '', description: products[0]?.name || '', quantity: 200, unitPrice: products[0]?.unitPrice || 0 },
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  const openQuotationForm = async () => {
    setFormError(null);
    setIsLoadingCustomers(true);
    try {
      const currentCustomers = await apiRequest<Customer[]>('/customers');
      setCustomers(currentCustomers);
      setSelectedCustomerId((currentId) => (
        currentCustomers.some((customer) => customer.id === currentId)
          ? currentId
          : currentCustomers[0]?.id ?? ''
      ));
    } catch (error) {
      setCustomers([]);
      setFormError(error instanceof Error ? error.message : 'Customer accounts could not be loaded.');
    } finally {
      setIsLoadingCustomers(false);
      setIsFormOpen(true);
    }
  };

  // Dynamic Totals Calculation
  const calculation = calculateQuotationTotals({
    lines: formLines,
    discountPercent,
    gstRate,
  });

  const handleAddLine = () => {
    const defaultProd = products[0];
    setFormLines([
      ...formLines,
      {
        productId: defaultProd?.id || '',
        description: defaultProd?.name || '',
        quantity: 100,
        unitPrice: defaultProd?.unitPrice || 0,
      },
    ]);
  };

  const handleRemoveLine = (idx: number) => {
    if (formLines.length === 1) return;
    setFormLines(formLines.filter((_, i) => i !== idx));
  };

  const handleProductChange = (idx: number, productId: string) => {
    const product = products.find((p) => p.id === productId);
    const updated = [...formLines];
    updated[idx] = {
      productId: product?.id || '',
      description: product?.name || '',
      quantity: updated[idx].quantity,
      unitPrice: product?.unitPrice || 0,
    };
    setFormLines(updated);
  };

  const handleDescriptionChange = (idx: number, description: string) => {
    const updated = [...formLines];
    updated[idx] = { ...updated[idx], description };
    setFormLines(updated);
  };

  const handleQtyChange = (idx: number, qty: number) => {
    const updated = [...formLines];
    updated[idx] = {
      ...updated[idx],
      quantity: Number.isFinite(qty) ? Math.max(1, qty) : 1,
    };
    setFormLines(updated);
  };

  const handlePriceChange = (idx: number, price: number) => {
    const updated = [...formLines];
    updated[idx] = {
      ...updated[idx],
      unitPrice: Number.isFinite(price) ? Math.max(0, price) : 0,
    };
    setFormLines(updated);
  };

  const handleSaveQuotation = async () => {
    setFormError(null);
    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (!customer) {
      setFormError('Please select a valid customer.');
      return;
    }

    if (formLines.length === 0 || formLines.some((line) =>
      !line.description.trim() && !products.some((product) => product.id === line.productId)
      || !Number.isFinite(line.quantity)
      || line.quantity <= 0
      || !Number.isFinite(line.unitPrice)
      || line.unitPrice < 0)) {
      setFormError('Each line needs a component name, a quantity greater than zero, and a unit price of zero or more.');
      return;
    }

    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 50) {
      setFormError('Special discount must be between 0% and 50%.');
      return;
    }

    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) {
      setFormError('GST rate must be between 0% and 28%.');
      return;
    }

    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 90) {
      setFormError('Validity must be between 1 and 90 days.');
      return;
    }

    if (notes.length > 2000) {
      setFormError('Commercial terms must be 2,000 characters or fewer.');
      return;
    }

    const validDateObj = new Date();
    validDateObj.setDate(validDateObj.getDate() + validDays);
    const validUntilDate = validDateObj.toISOString().split('T')[0];

    setIsSaving(true);
    try {
      const saved = await apiRequest<Quotation>('/quotations', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customer.id,
          validUntilDate,
          discountPercent,
          gstRate,
          notes,
          lines: formLines.map((line, index) => ({
            productId: line.productId || `custom-component-${index + 1}`,
            description: products.find((product) => product.id === line.productId)?.name ?? line.description.trim(),
            quantity: line.quantity,
            unitPrice: line.unitPrice,
          })),
        }),
      });
      await initializeRemoteWorkspace();
      setQuotations(getQuotations());
      setIsFormOpen(false);
      setPreviewMessage(null);
      setPreviewQuote(saved);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Quotation could not be saved.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleMarkAsSent = async () => {
    if (!previewQuote) return;
    setIsSaving(true);
    setPreviewMessage(null);
    try {
      const updated = await apiRequest<Quotation>(`/quotations/${previewQuote.id}/mark-sent`, { method: 'POST' });
      await initializeRemoteWorkspace();
      setQuotations(getQuotations());
      setPreviewQuote(updated);
      setPreviewMessage('Marked as sent. This records your confirmation; KaryaDesk does not verify delivery.');
    } catch (error) {
      setPreviewMessage(error instanceof Error ? error.message : 'Quotation could not be updated.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAcceptQuotation = async () => {
    if (!previewQuote) return;
    setIsSaving(true);
    setPreviewMessage(null);
    try {
      const result = await apiRequest<{ quotation: Quotation; invoice: Invoice }>(
        `/quotations/${previewQuote.id}/accept`,
        { method: 'POST' },
      );
      await initializeRemoteWorkspace();
      setQuotations(getQuotations());
      setPreviewQuote(result.quotation);
      setPreviewMessage(`Invoice ${result.invoice.invoiceNumber} created. It is now included in revenue and receivables.`);
    } catch (error) {
      setPreviewMessage(error instanceof Error ? error.message : 'The quotation could not be accepted.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteQuotation = async () => {
    if (!deleteTarget) return;
    setIsSaving(true);
    setDeleteError(null);
    try {
      await apiRequest<{ status: string }>(`/quotations/${deleteTarget.id}`, { method: 'DELETE' });
      await initializeRemoteWorkspace();
      setQuotations(getQuotations());
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Quotation could not be deleted.');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredQuotes = quotations.filter((q) => {
    return statusFilter === 'all' || q.status === statusFilter;
  });
  const previewCustomer = previewQuote
    ? customers.find((customer) => customer.id === previewQuote.customerId)
    : undefined;
  const previewEmailLink = previewQuote && previewCustomer
    ? (() => {
      const subject = `Quotation ${previewQuote.quoteNumber} - ${BRAND_CONFIG.companyName}`;
      const body = [
        `Dear ${previewCustomer.contactPerson},`,
        '',
        `Please find the quotation details for ${previewQuote.customerName}:`,
        `Quotation: ${previewQuote.quoteNumber}`,
        `Valid until: ${previewQuote.validUntilDate}`,
        '',
        ...previewQuote.lines.map((line) =>
          `${line.description} — ${line.quantity} x ${formatRupees(line.unitPrice)} = ${formatRupees(line.amount)}`),
        '',
        `Subtotal: ${formatRupees(previewQuote.subtotal)}`,
        `Discount: ${formatRupees(previewQuote.discountAmount)}`,
        `GST (${previewQuote.gstRate}%): ${formatRupees(previewQuote.gstAmount)}`,
        `Total: ${formatRupees(previewQuote.grandTotal)}`,
        '',
        previewQuote.notes ?? '',
        '',
        'Regards,',
        BRAND_CONFIG.companyName,
      ].join('\n');
      return `mailto:${encodeURIComponent(previewCustomer.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    })()
    : undefined;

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
            Sales & Quotations Register
          </h2>
          <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '2px' }}>
            Prepare, calculate GST, and record formal customer price quotes for precision component orders.
          </p>
        </div>

        {canCreate && (
          <button
            onClick={() => void openQuotationForm()}
            disabled={isLoadingCustomers}
            className="btn-primary"
            style={{ padding: '8px 16px', fontSize: '13px' }}
          >
            {isLoadingCustomers ? 'Loading customers…' : '+ Prepare New Quotation'}
          </button>
        )}
        {!canCreate && (
          <p role="status" style={{ color: 'var(--muted)', fontSize: '12px' }}>
            Quotation creation is available to owners, admins, and sales users.
          </p>
        )}
      </div>

      {/* Filter Tabs */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {[
          { id: 'all', label: 'All Quotations' },
          { id: 'draft', label: 'Draft' },
          { id: 'sent_demo', label: 'Sent' },
          { id: 'accepted', label: 'Accepted Orders' },
          { id: 'expired', label: 'Expired' },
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

      {/* Quotations Register Table */}
      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Quote #</th>
              <th>Customer</th>
              <th>Created</th>
              <th>Valid Until</th>
              <th className="num">Subtotal</th>
              <th className="num">18% GST</th>
              <th className="num">Grand Total (₹)</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredQuotes.map((q) => (
              <tr key={q.id}>
                <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{q.quoteNumber}</td>
                <td style={{ fontWeight: 600 }}>{q.customerName}</td>
                <td>{q.createdDate}</td>
                <td>{q.validUntilDate}</td>
                <td className="num">{formatRupees(q.subtotal)}</td>
                <td className="num">{formatRupees(q.gstAmount)}</td>
                <td className="num" style={{ fontWeight: 700, color: 'var(--ink)' }}>
                  {formatRupees(q.grandTotal)}
                </td>
                <td>
                  <span className={`badge ${
                    q.status === 'accepted'
                      ? 'badge-evergreen'
                      : q.status === 'draft'
                      ? 'badge-ochre'
                      : q.status === 'expired'
                      ? 'badge-terracotta'
                      : 'badge-neutral'
                  }`}>
                    {q.status === 'sent_demo' ? 'sent' : q.status.replace('_', ' ')}
                  </span>
                </td>
                <td>
                  <button
                    onClick={() => setPreviewQuote(q)}
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    Preview
                  </button>
                  {canDelete && (
                    <button type="button" className="btn-ghost" style={{ fontSize: '11px', padding: '3px 8px', color: 'var(--terracotta)' }}
                      onClick={() => { setDeleteError(null); setDeleteTarget(q); }}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* New Quotation Creation Modal */}
      {isFormOpen && (
        <div className="modal-overlay" onClick={() => setIsFormOpen(false)} role="dialog" aria-modal="true" aria-labelledby="new-quote-title">
          <div className="modal-content" style={{ maxWidth: '780px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
              <div>
                <span className="badge badge-evergreen" style={{ fontSize: '10px', marginBottom: '2px' }}>
                  Interactive Calculation Form
                </span>
                <h3 id="new-quote-title" style={{ fontSize: '16px', fontWeight: 600 }}>
                  Create Customer Quotation
                </h3>
              </div>
              <button onClick={() => !isSaving && setIsFormOpen(false)} className="btn-ghost" aria-label="Close quote form">
                <IconClose size={14} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {formError && (
                <div style={{
                  padding: '10px 14px',
                  backgroundColor: 'var(--terracotta-subtle)',
                  border: '1px solid #E8C1B7',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                  color: 'var(--terracotta-ink)',
                }}>
                  {formError}
                </div>
              )}

              {/* Customer & Validity row */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Customer Account *
                  </label>
                  {customers.length > 0 ? (
                    <select
                      value={selectedCustomerId}
                      onChange={(e) => setSelectedCustomerId(e.target.value)}
                      className="select-field"
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName} ({c.city})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="empty-state" role="status" style={{ alignItems: 'flex-start', padding: '10px' }}>
                      <span>No customer accounts are available yet. Add a customer before creating a quotation.</span>
                      {canAddCustomer ? (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setIsFormOpen(false);
                            onNavigate('/customers');
                          }}
                        >
                          Add a customer
                        </button>
                      ) : (
                        <span>Ask an owner or admin to add a customer account.</span>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Validity (Days)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="90"
                    value={validDays}
                    onChange={(e) => setValidDays(Number(e.target.value))}
                    className="input-text"
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    GST Rate (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="28"
                    step="any"
                    value={gstRate}
                    onChange={(e) => setGstRate(Number(e.target.value))}
                    className="input-text"
                  />
                </div>
              </div>

              {/* Line Items */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Component Line Items
                  </label>
                  <button onClick={handleAddLine} className="btn-secondary" style={{ fontSize: '11px', padding: '2px 8px' }}>
                    + Add Item
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {formLines.map((line, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '3fr 1fr 1fr 1fr auto',
                        gap: '8px',
                        alignItems: 'center',
                        padding: '8px 10px',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--hairline)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <div>
                        <select
                          value={line.productId}
                          onChange={(e) => handleProductChange(idx, e.target.value)}
                          className="select-field"
                          style={{ fontSize: '12px' }}
                        >
                          <option value="">Custom component (enter a name below)</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (HSN: {p.hsnCode})
                            </option>
                          ))}
                        </select>
                        {!products.some((product) => product.id === line.productId) && (
                          <label style={{ display: 'block', fontSize: '11px', marginTop: '6px' }}>
                            Custom component name *
                            <input
                              type="text"
                              value={line.description}
                              onChange={(e) => handleDescriptionChange(idx, e.target.value)}
                              placeholder="e.g. Custom machined spacer"
                              aria-label={`Component description ${idx + 1}`}
                              maxLength={200}
                              className="input-text"
                              style={{ fontSize: '12px', marginTop: '4px' }}
                            />
                          </label>
                        )}
                      </div>

                      <div>
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={line.quantity}
                          onChange={(e) => handleQtyChange(idx, Number(e.target.value))}
                          aria-label={`Quantity ${idx + 1}`}
                          className="input-text"
                          style={{ fontSize: '12px' }}
                        />
                      </div>

                      <div>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.unitPrice}
                          onChange={(e) => handlePriceChange(idx, Number(e.target.value))}
                          aria-label={`Unit price ${idx + 1}`}
                          className="input-text"
                          style={{ fontSize: '12px' }}
                        />
                      </div>

                      <div className="num" style={{ fontWeight: 600, fontSize: '12px', textAlign: 'right' }}>
                        {formatRupees(line.quantity * line.unitPrice)}
                      </div>

                      <div>
                        <button
                          onClick={() => handleRemoveLine(idx)}
                          disabled={formLines.length === 1}
                          className="btn-ghost"
                          style={{ color: 'var(--terracotta)', padding: '4px' }}
                          title="Remove line"
                        >
                          &times;
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Discount and Summary Calculations */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', alignItems: 'flex-start' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Special Discount (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="any"
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(Number(e.target.value))}
                    className="input-text"
                    style={{ width: '120px' }}
                  />

                  <div style={{ marginTop: '12px' }}>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                      Commercial Terms / Notes
                    </label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      maxLength={2000}
                      className="textarea-field"
                      rows={2}
                      style={{ fontSize: '12px' }}
                    />
                  </div>
                </div>

                {/* Calculation Summary Box */}
                <div style={{
                  padding: '12px 16px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--hairline-strong)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  fontSize: '13px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--muted)' }}>Subtotal:</span>
                    <span className="num" style={{ fontWeight: 500 }}>{formatRupees(calculation.subtotal)}</span>
                  </div>

                  {calculation.discountAmount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--evergreen)' }}>
                      <span>Discount ({calculation.discountPercent}%):</span>
                      <span className="num">- {formatRupees(calculation.discountAmount)}</span>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--muted)' }}>Taxable Amount:</span>
                    <span className="num" style={{ fontWeight: 500 }}>{formatRupees(calculation.taxableAmount)}</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--muted)' }}>GST @ {calculation.gstRate}%:</span>
                    <span className="num" style={{ fontWeight: 500 }}>{formatRupees(calculation.gstAmount)}</span>
                  </div>

                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '1px solid var(--hairline)',
                    paddingTop: '6px',
                    fontWeight: 700,
                    fontSize: '15px',
                    color: 'var(--ink)',
                  }}>
                    <span>Grand Total:</span>
                    <span className="num">{formatRupees(calculation.grandTotal)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 20px', borderTop: '1px solid var(--hairline)', backgroundColor: 'var(--surface-alt)' }}>
              <button onClick={() => setIsFormOpen(false)} disabled={isSaving} className="btn-secondary">
                Cancel
              </button>
              <button
                onClick={() => void handleSaveQuotation()}
                disabled={isSaving || customers.length === 0}
                className="btn-primary"
              >
                {isSaving ? 'Saving…' : 'Save as Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Quotation Preview Drawer / Modal */}
      {previewQuote && (
        <div className="modal-overlay" onClick={() => setPreviewQuote(null)} role="dialog" aria-modal="true" aria-labelledby="preview-quote-title">
          <div className="modal-content" style={{ maxWidth: '720px', backgroundColor: '#FFFFFF' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)', backgroundColor: 'var(--surface)' }}>
              <div>
                <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                  FORMAL COMMERCIAL QUOTE
                </span>
                <h3 id="preview-quote-title" style={{ fontSize: '16px', fontWeight: 600 }}>
                  {previewQuote.quoteNumber}
                </h3>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                {previewEmailLink && (
                  <a
                    className="btn-secondary"
                    style={{ fontSize: '12px', textDecoration: 'none' }}
                    href={previewEmailLink}
                  >
                    Open Mail App
                  </a>
                )}
                {canCreate && previewQuote.status === 'draft' && (
                  <button disabled={isSaving} onClick={() => void handleMarkAsSent()} className="btn-secondary" style={{ fontSize: '12px' }}>
                    Mark as Sent
                  </button>
                )}
                {canCreate && !previewQuote.invoiceId && ['draft', 'sent_demo', 'accepted'].includes(previewQuote.status) && (
                  <button disabled={isSaving} onClick={() => void handleAcceptQuotation()} className="btn-primary" style={{ fontSize: '12px' }}>
                    {isSaving ? 'Processing…' : 'Accept & Create Invoice'}
                  </button>
                )}
                {previewQuote.invoiceId && (
                  <button onClick={() => onNavigate('/receivables')} className="btn-secondary" style={{ fontSize: '12px' }}>
                    View Invoice
                  </button>
                )}
                <button onClick={() => window.print()} className="btn-secondary" style={{ fontSize: '12px' }}>
                  Print Quote
                </button>
                <button onClick={() => setPreviewQuote(null)} className="btn-ghost" aria-label="Close preview">
                  <IconClose size={14} />
                </button>
              </div>
            </div>

            {/* Printable Document Body */}
            <div style={{ padding: '30px', color: '#111111', fontSize: '13px', lineHeight: 1.5 }}>
              {previewMessage && (
                <p role="status" style={{ padding: '8px 10px', marginBottom: '12px', backgroundColor: 'var(--surface-alt)', color: 'var(--ink-secondary)' }}>
                  {previewMessage}
                </p>
              )}
              {/* Header Letterhead */}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #222222', paddingBottom: '16px', marginBottom: '20px' }}>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#111111' }}>{BRAND_CONFIG.companyName}</h2>
                  <div style={{ fontSize: '12px', color: '#555555' }}>{BRAND_CONFIG.location}</div>
                  <div style={{ fontSize: '12px', color: '#555555' }}>Business tax ID not configured</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '16px', fontWeight: 700 }}>QUOTATION</div>
                  <div style={{ fontSize: '12px', color: '#555555' }}>Quote #: <strong>{previewQuote.quoteNumber}</strong></div>
                  <div style={{ fontSize: '12px', color: '#555555' }}>Date: {previewQuote.createdDate}</div>
                  <div style={{ fontSize: '12px', color: '#555555' }}>Valid Until: {previewQuote.validUntilDate}</div>
                </div>
              </div>

              {/* Recipient */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', textTransform: 'uppercase', color: '#777777', fontWeight: 600 }}>Quotation Prepared For:</div>
                <div style={{ fontSize: '15px', fontWeight: 700, marginTop: '2px' }}>{previewQuote.customerName}</div>
              </div>

              {/* Table of items */}
              <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '20px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #CCCCCC', backgroundColor: '#F5F5F5' }}>
                    <th style={{ padding: '8px', textAlign: 'left', fontSize: '11px' }}>#</th>
                    <th style={{ padding: '8px', textAlign: 'left', fontSize: '11px' }}>Item Description</th>
                    <th style={{ padding: '8px', textAlign: 'right', fontSize: '11px' }}>Qty</th>
                    <th style={{ padding: '8px', textAlign: 'right', fontSize: '11px' }}>Unit Rate (₹)</th>
                    <th style={{ padding: '8px', textAlign: 'right', fontSize: '11px' }}>Amount (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {previewQuote.lines.map((l, i) => (
                    <tr key={l.id} style={{ borderBottom: '1px solid #EEEEEE' }}>
                      <td style={{ padding: '8px' }}>{i + 1}</td>
                      <td style={{ padding: '8px', fontWeight: 500 }}>{l.description}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>{l.quantity}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>{formatRupees(l.unitPrice)}</td>
                      <td style={{ padding: '8px', textAlign: 'right', fontWeight: 600 }}>{formatRupees(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals Section */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '24px' }}>
                <div style={{ width: '260px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#666666' }}>Subtotal:</span>
                    <span style={{ fontWeight: 600 }}>{formatRupees(previewQuote.subtotal)}</span>
                  </div>
                  {previewQuote.discountAmount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#2E7D32' }}>
                      <span>Discount ({previewQuote.discountPercent}%):</span>
                      <span>- {formatRupees(previewQuote.discountAmount)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#666666' }}>GST @ {previewQuote.gstRate}%:</span>
                    <span>{formatRupees(previewQuote.gstAmount)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '2px solid #222222', paddingTop: '6px', fontSize: '15px', fontWeight: 700 }}>
                    <span>Grand Total:</span>
                    <span>{formatRupees(previewQuote.grandTotal)}</span>
                  </div>
                </div>
              </div>

              {/* Notes */}
              {previewQuote.notes && (
                <div style={{ padding: '12px', backgroundColor: '#F9F9F9', border: '1px solid #E0E0E0', borderRadius: '4px', fontSize: '12px' }}>
                  <strong>Terms & Conditions:</strong> {previewQuote.notes}
                </div>
              )}
              <ConfirmModal
                isOpen={Boolean(deleteTarget)}
                title="Delete quotation and related records?"
                message={`Delete ${deleteTarget?.quoteNumber ?? 'this quotation'}? If it has an invoice, the invoice, receipts, and pending follow-up proposals will also be deleted.`}
                warningText={deleteError ?? 'This cannot be undone. The removed values and related records will be noted in the audit log.'}
                confirmLabel={isSaving ? 'Deleting…' : 'Delete quotation'}
                isDanger
                onConfirm={() => void handleDeleteQuotation()}
                onCancel={() => !isSaving && setDeleteTarget(null)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
