import React, { FormEvent, useState } from 'react';
import { apiRequest } from '../services/apiClient';
import { SessionUser } from '../types/auth';

interface AccountViewProps {
  user: SessionUser;
}

export const AccountView: React.FC<AccountViewProps> = ({ user }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage('');
    setError('');
    if (newPassword !== confirmation) {
      setError('The new passwords do not match.');
      return;
    }

    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
      setMessage('Password updated. Other active sessions have been signed out.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Password could not be changed.');
    }
  };

  return (
    <section className="settings-section">
      <header className="settings-header">
        <div>
          <h2 className="display-serif" style={{ fontSize: '24px' }}>My Account</h2>
          <p>Manage your sign-in details for this local business workspace.</p>
        </div>
      </header>
      <dl className="account-details">
        <div><dt>Name</dt><dd>{user.displayName}</dd></div>
        <div><dt>Email</dt><dd>{user.email}</dd></div>
        <div><dt>Role</dt><dd>{user.role}</dd></div>
      </dl>
      <form className="account-form" onSubmit={handleSubmit}>
        <h3>Change password</h3>
        <label>
          Current password
          <input className="input-text" type="password" autoComplete="current-password" minLength={1}
            required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
        </label>
        <label>
          New password
          <input className="input-text" type="password" autoComplete="new-password" minLength={12} maxLength={128}
            required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
        </label>
        <label>
          Confirm new password
          <input className="input-text" type="password" autoComplete="new-password" minLength={12} maxLength={128}
            required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <button type="submit" className="btn-primary">Update password</button>
      </form>
    </section>
  );
};
