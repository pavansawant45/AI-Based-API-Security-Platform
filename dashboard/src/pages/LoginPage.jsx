import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { GATEWAY_URL } from '../api/client';
import { useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { isAuthenticated, signIn } = useAuth();
  const navigate = useNavigate();

  const [keyInput, setKeyInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    const result = await signIn(keyInput);
    setSubmitting(false);

    if (result.ok) {
      setKeyInput('');
      navigate('/', { replace: true });
    } else {
      setError(result.error);
    }
  }

  return (
    <div className="login-wrapper">
      <div className="login-card">
        <h1 className="login-title">API Security Dashboard</h1>
        <p className="login-sub">
          Enter your administrator API key to access monitoring and security controls.
        </p>

        {error && (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="admin-api-key" className="field-label">
              Admin API Key
            </label>
            <input
              id="admin-api-key"
              type="password"
              className="input mono"
              placeholder="Enter x-api-key value"
              autoComplete="off"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              disabled={submitting}
              autoFocus
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={submitting}
          >
            {submitting ? 'Verifying…' : 'Sign In'}
          </button>
        </form>

        <div className="login-note">
          Gateway: <span className="mono">{GATEWAY_URL}</span>
          <br />
          Your key is kept only in browser memory and <span className="mono">sessionStorage</span> for this tab, sent via the <span className="mono">x-api-key</span> header.
        </div>
      </div>
    </div>
  );
}
