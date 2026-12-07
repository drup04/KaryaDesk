import React, { useState } from 'react';
import { BRAND_CONFIG } from '../config/brand';
import { apiRequest } from '../services/apiClient';
import { initializeRemoteWorkspace } from '../services/remoteWorkspace';
import { ConfirmModal } from '../components/common/ConfirmModal';

export const PrivacyView: React.FC<{ canClearWorkspace: boolean }> = ({ canClearWorkspace }) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const clearWorkspace = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<{ status: string }>('/workspace/clear', { method: 'POST', body: '{}' });
      await initializeRemoteWorkspace();
      setConfirmClear(false);
      setNotice('Workspace business records were cleared. Staff accounts and the audit log were retained; customer portal accounts were removed.');
    } catch (clearError) {
      setError(clearError instanceof Error ? clearError.message : 'Workspace data could not be cleared.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{
      maxWidth: '820px',
      margin: '0 auto',
      backgroundColor: 'var(--surface)',
      border: '1px solid var(--hairline)',
      borderRadius: 'var(--radius-sm)',
      padding: '32px',
      display: 'flex',
      flexDirection: 'column',
      gap: '20px',
    }}>
      <div>
        <span className="badge badge-ochre" style={{ marginBottom: '8px' }}>
          Prototype Scope Disclaimer
        </span>
        <h2 className="display-serif" style={{ fontSize: '26px', fontWeight: 600 }}>
          Workspace Data & Prototype Notice
        </h2>
        <p style={{ color: 'var(--muted)', fontSize: '13px', marginTop: '4px' }}>
          Document draft version 1.0 • For prototype verification only. Not legal advice.
        </p>
      </div>

      <div style={{
        padding: '14px 16px',
        backgroundColor: 'var(--ochre-subtle)',
        border: '1px solid #ECDAB8',
        borderRadius: 'var(--radius-sm)',
        fontSize: '13px',
        lineHeight: 1.5,
        color: 'var(--ochre-ink)',
      }}>
        <strong>Notice:</strong> {BRAND_CONFIG.productName} stores workspace records in the configured MongoDB Atlas database. It does not connect to external email, SMS, or messaging systems.
      </div>

      {canClearWorkspace && (
        <section className="settings-section" aria-labelledby="clear-workspace-title">
          <h3 id="clear-workspace-title">Delete workspace records</h3>
          <p>Owners and admins can remove all customers, products, invoices, expenses, quotations, and approval proposals. Linked customer portal accounts are removed; staff accounts and the audit log are retained.</p>
          {error && <p className="auth-error" role="alert">{error}</p>}
          {notice && <p className="form-success" role="status">{notice}</p>}
          <button type="button" className="btn-danger" disabled={busy} onClick={() => setConfirmClear(true)}>
            {busy ? 'Deleting…' : 'Clear all workspace records'}
          </button>
        </section>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', lineHeight: 1.6, color: 'var(--ink)' }}>
        <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', marginTop: '8px' }}>
          1. Workspace Records
        </h3>
        <p>
          New workspaces start without sample customers, invoices, expenses, or quotations. Records entered by workspace users are stored in the configured database. Do not enter information unless you are authorized to store it there.
        </p>

        <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', marginTop: '8px' }}>
          2. Simulated Communications & Network Isolation
        </h3>
        <p>
          The platform does not connect to any live SMTP email server, SMS gateway, WhatsApp API, or third-party messaging service. Actions labeled &ldquo;Simulate send&rdquo; only record an event within the local prototype audit database to demonstrate state transitions. No real network transmission to customers or suppliers will ever occur.
        </p>

        <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', marginTop: '8px' }}>
          3. Data Storage
        </h3>
        <p>
          The browser keeps a local working copy of workspace records and synchronizes changes with the backend, which uses the configured MongoDB Atlas database. Do not treat browser storage as a backup.
        </p>

        <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', marginTop: '8px' }}>
          4. Prototype Legal Notice
        </h3>
        <p>
          This document represents draft prototype descriptive text. It does not constitute a formal privacy policy, terms of service, regulatory compliance claim (such as under the Digital Personal Data Protection Act of India), or warranty of data fitness for accounting decisions.
        </p>
      </div>
      <ConfirmModal
        isOpen={confirmClear}
        title="Clear all workspace records?"
        message="This permanently removes all business records and approval proposals from the workspace. This action cannot be undone."
        warningText="Staff accounts and the audit history are retained. Linked customer portal accounts are deleted and the action is logged."
        confirmLabel={busy ? 'Deleting…' : 'Clear all records'}
        isDanger
        onConfirm={() => void clearWorkspace()}
        onCancel={() => !busy && setConfirmClear(false)}
      />
    </div>
  );
};
