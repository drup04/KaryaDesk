import React, { useEffect, useState } from 'react';
import { Invoice, Quotation, Customer } from '../types/business';
import { SessionUser } from '../types/auth';
import { apiRequest } from '../services/apiClient';
import { formatRupees } from '../services/financeCalculations';

interface CustomerPortalData {
  customer: Customer;
  invoices: Invoice[];
  quotations: Quotation[];
}

interface CustomerPortalViewProps {
  user: SessionUser;
  onLogout: () => Promise<void>;
}

export const CustomerPortalView: React.FC<CustomerPortalViewProps> = ({ user, onLogout }) => {
  const [data, setData] = useState<CustomerPortalData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<CustomerPortalData>('/customer-portal')
      .then(setData)
      .catch((loadError: unknown) => {
        setError(loadError instanceof Error ? loadError.message : 'Customer account could not be loaded.');
      });
  }, []);

  const handleLogout = async () => {
    setLogoutError(null);
    try {
      await onLogout();
    } catch (logoutFailure) {
      setLogoutError(logoutFailure instanceof Error ? logoutFailure.message : 'Could not sign out.');
    }
  };

  return (
    <main className="customer-portal">
      <header className="customer-portal-header">
        <div>
          <p className="auth-eyebrow">CUSTOMER PORTAL</p>
          <h1 className="display-serif">Your business account</h1>
          <p>Signed in as {user.displayName}. This view is limited to your account.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void handleLogout()}>Sign out</button>
      </header>

      {error && <p className="auth-error" role="alert">{error}</p>}
      {logoutError && <p className="auth-error" role="alert">{logoutError}</p>}
      {!data && !error && <p role="status">Loading your account…</p>}
      {data && (
        <>
          <section className="customer-portal-card">
            <h2>{data.customer.companyName}</h2>
            <p>{data.customer.contactPerson} · {data.customer.email}</p>
            <p>{data.customer.city} · Payment terms: {data.customer.paymentTermsDays} days</p>
            <strong>Outstanding balance: {formatRupees(data.customer.outstandingBalance)}</strong>
          </section>

          <section className="customer-portal-card">
            <h2>Your invoices</h2>
            <div className="data-table-container">
              <table className="data-table">
                <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Status</th><th className="num">Balance</th></tr></thead>
                <tbody>
                  {data.invoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>{invoice.invoiceNumber}</td><td>{invoice.invoiceDate}</td><td>{invoice.dueDate}</td>
                      <td>{invoice.status}</td><td className="num">{formatRupees(invoice.balanceDue)}</td>
                    </tr>
                  ))}
                  {data.invoices.length === 0 && <tr><td colSpan={5}>No invoices are available.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="customer-portal-card">
            <h2>Your quotations</h2>
            <div className="data-table-container">
              <table className="data-table">
                <thead><tr><th>Quotation</th><th>Created</th><th>Valid until</th><th>Status</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {data.quotations.map((quotation) => (
                    <tr key={quotation.id}>
                      <td>{quotation.quoteNumber}</td><td>{quotation.createdDate}</td><td>{quotation.validUntilDate}</td>
                      <td>{quotation.status}</td><td className="num">{formatRupees(quotation.grandTotal)}</td>
                    </tr>
                  ))}
                  {data.quotations.length === 0 && <tr><td colSpan={5}>No quotations are available.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </main>
  );
};
