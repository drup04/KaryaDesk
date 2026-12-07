import React, { FormEvent, useEffect, useState } from 'react';
import { App } from '../../App';
import { ApiError, apiRequest } from '../../services/apiClient';
import { initializeRemoteWorkspace } from '../../services/remoteWorkspace';
import { SessionUser } from '../../types/auth';

type GateState = 'checking' | 'login' | 'password_change' | 'application' | 'error';

export const AuthGate: React.FC = () => {
  const [gateState, setGateState] = useState<GateState>('checking');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  const [showRecoveryHelp, setShowRecoveryHelp] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const openWorkspace = async (activeUser: SessionUser) => {
    setUser(activeUser);
    if (activeUser.mustChangePassword) {
      setGateState('password_change');
      setPassword('');
      return;
    }
    if (!activeUser.customerId) {
      await initializeRemoteWorkspace();
    }
    setGateState('application');
    setError('');
  };

  const checkSession = async () => {
    try {
      const setup = await apiRequest<{ ownerRequired: boolean }>('/auth/setup-status');
      if (setup.ownerRequired) {
        setIsRegistering(true);
        setGateState('login');
        return;
      }

      try {
        const result = await apiRequest<{ user: SessionUser }>('/auth/me');
        await openWorkspace(result.user);
      } catch (sessionError) {
        if (sessionError instanceof ApiError && sessionError.status === 401) {
          setGateState('login');
          return;
        }
        throw sessionError;
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not connect to the backend.');
      setGateState('error');
    }
  };

  useEffect(() => {
    void checkSession();
  }, []);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await apiRequest<{ user: SessionUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await openWorkspace(result.user);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Sign-in failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegister = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await apiRequest<{ user: SessionUser }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ displayName, email, password }),
      });
      await openWorkspace(result.user);
    } catch (registrationError) {
      setError(registrationError instanceof Error ? registrationError.message : 'Account could not be created.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordChange = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      const result = await apiRequest<{ user: SessionUser }>('/auth/me');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await openWorkspace(result.user);
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : 'Password could not be changed.');
    }
  };

  const handleLogout = async () => {
    await apiRequest('/auth/logout', { method: 'POST', body: '{}' });
    setUser(null);
    setPassword('');
    setGateState('login');
  };

  if (gateState === 'application' && user) {
    return <App user={user} onLogout={handleLogout} />;
  }

  return (
    <div className="auth-page">
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-brand">
          <span className="auth-brand-mark" aria-hidden="true" />
          <span>KaryaDesk</span>
        </div>
        {gateState === 'checking' && <p role="status">Checking local workspace…</p>}
        {gateState === 'login' && isRegistering && (
          <>
            <p className="auth-eyebrow">CREATE YOUR WORKSPACE ACCOUNT</p>
            <h1 id="auth-title">Create an account</h1>
            <p className="auth-copy">
              The first account becomes the workspace owner. Later self-registered accounts have Viewer access.
            </p>
            <form className="auth-form" onSubmit={handleRegister}>
              <label>
                Name
                <input autoComplete="name" className="input-text" type="text" maxLength={100} required value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)} />
              </label>
              <label>
                Email
                <input autoComplete="email" className="input-text" type="email" maxLength={254} required value={email}
                  onChange={(event) => setEmail(event.target.value)} />
              </label>
              <label>
                Password
                <input autoComplete="new-password" className="input-text" type="password" minLength={12} maxLength={128}
                  required value={password} onChange={(event) => setPassword(event.target.value)} />
              </label>
              <label>
                Confirm password
                <input autoComplete="new-password" className="input-text" type="password" minLength={12} maxLength={128}
                  required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </label>
              <button type="submit" className="btn-primary" disabled={isSubmitting}>
                {isSubmitting ? 'Creating account…' : 'Create account'}
              </button>
            </form>
            <p className="auth-switch">
              Already have an account?{' '}
              <button type="button" onClick={() => {
                setIsRegistering(false);
                setShowRecoveryHelp(false);
                setPassword('');
                setConfirmPassword('');
                setError('');
              }}>Sign in</button>
            </p>
          </>
        )}
        {gateState === 'login' && !isRegistering && (
          <>
            <p className="auth-eyebrow">PRIVATE BUSINESS WORKSPACE</p>
            <h1 id="auth-title">Sign in to continue</h1>
            <p className="auth-copy">Use the account created by your workspace owner or administrator.</p>
            <form className="auth-form" onSubmit={handleLogin}>
              <label>
                Email
                <input autoComplete="username" className="input-text" type="email" required value={email}
                  onChange={(event) => setEmail(event.target.value)} />
              </label>
              <label>
                Password
                <input autoComplete="current-password" className="input-text" type="password" required value={password}
                  onChange={(event) => setPassword(event.target.value)} />
              </label>
              <button type="submit" className="btn-primary" disabled={isSubmitting}>
                {isSubmitting ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
            <p className="auth-switch">
              New to KaryaDesk?{' '}
              <button type="button" onClick={() => {
                setIsRegistering(true);
                setShowRecoveryHelp(false);
                setPassword('');
                setConfirmPassword('');
                setError('');
              }}>Create an account</button>
            </p>
            <p className="auth-switch">
              <button type="button" onClick={() => setShowRecoveryHelp((visible) => !visible)}>
                {showRecoveryHelp ? 'Hide password recovery help' : 'Forgot password?'}
              </button>
            </p>
            {showRecoveryHelp && (
              <div className="auth-help auth-recovery" role="note">
                <strong>Password recovery</strong>
                <p>For security, password resets are handled by your workspace owner or administrator; this app does not send recovery emails.</p>
                <p>Staff and customer accounts: ask the owner/admin to issue a temporary password from Team Accounts. You will need to set a new password at sign-in.</p>
                <p>Owner account: on the machine hosting the backend, stop the backend, open the Backend folder, and run <code>npm run reset-password</code>. Existing sessions will be revoked.</p>
              </div>
            )}
          </>
        )}
        {gateState === 'password_change' && (
          <>
            <p className="auth-eyebrow">ACCOUNT SECURITY</p>
            <h1 id="auth-title">Set a personal password</h1>
            <p className="auth-copy">A password change is required before opening the workspace.</p>
            <form className="auth-form" onSubmit={handlePasswordChange}>
              {!password && (
                <label>
                  Temporary or current password
                  <input autoComplete="current-password" className="input-text" type="password" required value={password}
                    onChange={(event) => setPassword(event.target.value)} />
                </label>
              )}
              <label>
                New password
                <input autoComplete="new-password" className="input-text" type="password" minLength={12} maxLength={128}
                  required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
              </label>
              <label>
                Confirm new password
                <input autoComplete="new-password" className="input-text" type="password" minLength={12} maxLength={128}
                  required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </label>
              <button type="submit" className="btn-primary">Change password</button>
            </form>
          </>
        )}
        {gateState === 'error' && (
          <>
            <p className="auth-eyebrow">BACKEND UNAVAILABLE</p>
            <h1 id="auth-title">Could not load the workspace</h1>
            <p className="auth-copy">{error}</p>
            <button type="button" className="btn-secondary" onClick={() => void checkSession()}>Try again</button>
          </>
        )}
        {error && gateState !== 'error' && <p className="auth-error" role="alert">{error}</p>}
      </section>
    </div>
  );
};
