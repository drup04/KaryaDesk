import React, { FormEvent, useEffect, useState } from 'react';
import { apiRequest } from '../services/apiClient';
import { SessionUser, UserRole } from '../types/auth';
import { ConfirmModal } from '../components/common/ConfirmModal';

interface TeamViewProps {
  currentUser: SessionUser;
}

interface TeamResponse {
  user: SessionUser;
  temporaryPassword: string;
}

const ALL_ROLES: UserRole[] = ['owner', 'admin', 'finance', 'sales', 'viewer'];
const ADMIN_ROLES: UserRole[] = ['finance', 'sales', 'viewer'];

export const TeamView: React.FC<TeamViewProps> = ({ currentUser }) => {
  const [users, setUsers] = useState<SessionUser[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('finance');
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SessionUser | null>(null);

  const availableRoles = currentUser.role === 'owner' ? ALL_ROLES : ADMIN_ROLES;

  const refreshUsers = async () => {
    const result = await apiRequest<SessionUser[]>('/users');
    setUsers(result);
  };

  useEffect(() => {
    void refreshUsers().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'Could not load team accounts.');
    });
  }, []);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setTemporaryPassword(null);
    try {
      const created = await apiRequest<TeamResponse>('/users', {
        method: 'POST',
        body: JSON.stringify({ displayName, email, role }),
      });
      setTemporaryPassword(created.temporaryPassword ?? null);
      setNotice(`Account created for ${created.user.email}. Share the temporary password directly.`);
      setDisplayName('');
      setEmail('');
      await refreshUsers();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Account could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const updateUser = async (target: SessionUser, updates: { role?: UserRole; active?: boolean }) => {
    setError('');
    setNotice('');
    try {
      await apiRequest<SessionUser>(`/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      setNotice(`Updated access for ${target.email}.`);
      await refreshUsers();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Account could not be updated.');
    }
  };

  const resetPassword = async (target: SessionUser) => {
    setError('');
    setNotice('');
    setTemporaryPassword(null);
    try {
      const result = await apiRequest<{ temporaryPassword: string }>(`/users/${target.id}/reset-password`, {
        method: 'POST',
        body: '{}',
      });
      setTemporaryPassword(result.temporaryPassword);
      setNotice(`Reset sign-in for ${target.email}. Existing sessions were revoked.`);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Password reset failed.');
    }
  };

  const deleteAccount = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest<{ status: string }>(`/users/${deleteTarget.id}`, { method: 'DELETE' });
      setNotice(`Deleted account for ${deleteTarget.email}. Their active sessions were revoked.`);
      setDeleteTarget(null);
      await refreshUsers();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Account could not be deleted.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="team-workspace">
      <header className="settings-header">
        <div>
          <p className="auth-eyebrow">WORKSPACE ACCESS</p>
          <h2 className="display-serif" style={{ fontSize: '24px' }}>Team Accounts</h2>
          <p>Create individual accounts and grant only the access each staff member needs.</p>
        </div>
      </header>

      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p className="form-success" role="status">{notice}</p>}
      {temporaryPassword && (
        <div className="temporary-password" role="status">
          <strong>Temporary password (shown once)</strong>
          <code>{temporaryPassword}</code>
          <span>Share it directly with this person. They must choose a new password at first sign-in.</span>
        </div>
      )}

      <form className="team-create-form" onSubmit={handleCreate}>
        <h3>Add a staff account</h3>
        <label>
          Name
          <input className="input-text" required maxLength={100} value={displayName}
            onChange={(event) => setDisplayName(event.target.value)} />
        </label>
        <label>
          Email
          <input className="input-text" type="email" required maxLength={254} value={email}
            onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>
          Role
          <select className="select-field" value={role} onChange={(event) => setRole(event.target.value as UserRole)}>
            {availableRoles.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>

      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Access controls</th></tr>
          </thead>
          <tbody>
            {users.map((item) => {
              const isSelf = item.id === currentUser.id;
              const isProtectedAccount = currentUser.role === 'admin' && ['owner', 'admin'].includes(item.role);
              const canManageAccess = !isSelf && !isProtectedAccount;
              const canChangeRole = canManageAccess && !item.customerId;
              return (
                <tr key={item.id}>
                  <td>{item.displayName}{isSelf ? ' (you)' : ''}</td>
                  <td>{item.email}</td>
                  <td>
                    {item.customerId ? <span className="badge badge-neutral">Customer portal</span> : (
                      <select className="select-field" value={item.role} disabled={!canChangeRole}
                        onChange={(event) => void updateUser(item, { role: event.target.value as UserRole })}>
                        {availableRoles.map((itemRole) => <option key={itemRole} value={itemRole}>{itemRole}</option>)}
                        {!availableRoles.includes(item.role) && <option value={item.role}>{item.role}</option>}
                      </select>
                    )}
                  </td>
                  <td>{item.active ? 'Active' : 'Deactivated'}{item.mustChangePassword ? ' • Password change required' : ''}</td>
                  <td>
                    <div className="team-row-actions">
                      <button type="button" className="btn-secondary" disabled={!canManageAccess}
                        onClick={() => void updateUser(item, { active: !item.active })}>
                        {item.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                      {canManageAccess && (
                        <button type="button" className="btn-ghost" onClick={() => void resetPassword(item)}>
                          Reset password
                        </button>
                      )}
                      {canManageAccess && (
                        <button type="button" className="btn-ghost" style={{ color: 'var(--terracotta)' }}
                          onClick={() => setDeleteTarget(item)}>
                          Delete account
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {users.length === 0 && <tr><td colSpan={5}>No team accounts found.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="auth-help">
        Roles: owner controls the workspace; admin manages staff; finance reviews financial and approval workflows; sales manages quotes and proposals; viewer has read-only access.
      </p>
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete account?"
        message={`Permanently delete the sign-in for ${deleteTarget?.email ?? 'this user'}? Their active sessions will be revoked.`}
        warningText="This cannot be undone. You cannot delete your own account, and an admin cannot delete an owner or admin account. Account deletion is recorded in the audit log."
        confirmLabel={busy ? 'Deleting…' : 'Delete account'}
        isDanger
        onConfirm={() => void deleteAccount()}
        onCancel={() => !busy && setDeleteTarget(null)}
      />
    </div>
  );
};
