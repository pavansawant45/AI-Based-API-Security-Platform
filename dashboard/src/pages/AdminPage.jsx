import React, { useCallback, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import { formatDateTime, formatUptime } from '../utils/format';

function IpListCard({
  title,
  endpoint,
  apiKey,
  entries,
  loading,
  error,
  onChanged,
  onAuthFailure,
}) {
  const [ip, setIp] = useState('');
  const [reason, setReason] = useState('');
  const [expiresLocal, setExpiresLocal] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmId, setConfirmId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  async function handleAdd(e) {
    e.preventDefault();
    setFormError('');

    const trimmedIp = ip.trim();
    if (!trimmedIp) {
      setFormError('Please enter a valid IPv4 or IPv6 address.');
      return;
    }

    const payload = { ip: trimmedIp };
    if (reason.trim()) payload.reason = reason.trim();

    if (expiresLocal) {
      const parsed = new Date(expiresLocal);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setFormError('Expiry time must be in the future.');
        return;
      }
      payload.expiresAt = parsed.toISOString();
    }

    setSubmitting(true);
    try {
      await apiRequest(endpoint, { apiKey, method: 'POST', body: payload });
      setIp('');
      setReason('');
      setExpiresLocal('');
      await onChanged();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        onAuthFailure();
        return;
      }
      setFormError(err.message || `Failed to add entry to ${title.toLowerCase()}.`);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(entry) {
    setFormError('');
    setDeletingId(entry._id);
    try {
      await apiRequest(`${endpoint}/${encodeURIComponent(entry._id)}`, {
        apiKey,
        method: 'DELETE',
      });
      setConfirmId(null);
      await onChanged();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        onAuthFailure();
        return;
      }
      setFormError(err.message || `Failed to remove ${entry.ip}.`);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">{title}</h2>
        <span className="small muted">{entries.length} entries</span>
      </div>

      <div className="card-body">
        {error && (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        )}

        {formError && (
          <div className="banner banner-error" role="alert">
            {formError}
          </div>
        )}

        <form className="inline-form" onSubmit={handleAdd}>
          <div>
            <label className="field-label">IP Address</label>
            <input
              className="input mono"
              placeholder="e.g. 203.0.113.10"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <label className="field-label">Reason (optional)</label>
            <input
              className="input"
              placeholder="Why is this IP listed?"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <label className="field-label">Expires (optional)</label>
            <input
              type="datetime-local"
              className="input"
              value={expiresLocal}
              onChange={(e) => setExpiresLocal(e.target.value)}
              disabled={submitting}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Adding…' : 'Add'}
          </button>
        </form>

        <div className="table-wrap">
          {loading && entries.length === 0 ? (
            <div className="state-box">Loading {title.toLowerCase()}…</div>
          ) : entries.length === 0 ? (
            <div className="state-box">No entries in {title.toLowerCase()}.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>IP</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Expires</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry._id}>
                    <td className="mono">{entry.ip}</td>
                    <td className="small">{entry.reason || '—'}</td>
                    <td>
                      <span
                        className={`badge ${
                          entry.active ? 'badge-green' : 'badge-neutral'
                        }`}
                      >
                        {entry.active ? 'Active' : 'Expired'}
                      </span>
                    </td>
                    <td className="small">
                      {entry.expiresAt ? formatDateTime(entry.expiresAt) : 'Permanent'}
                    </td>
                    <td>
                      {confirmId === entry._id ? (
                        <div className="confirm-inline">
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={deletingId === entry._id}
                            onClick={() => handleDelete(entry)}
                          >
                            {deletingId === entry._id ? 'Removing…' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={deletingId === entry._id}
                            onClick={() => setConfirmId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => setConfirmId(entry._id)}
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function serviceBadge(status) {
  if (status === 'connected' || status === 'healthy') return 'badge badge-green';
  if (status === 'degraded' || status === 'unhealthy') return 'badge badge-amber';
  return 'badge badge-red';
}

export default function AdminPage() {
  const { apiKey, signOut } = useAuth();
  const { system, refreshSystem } = useOutletContext();

  const [blacklist, setBlacklist] = useState([]);
  const [whitelist, setWhitelist] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');

  const loadLists = useCallback(async () => {
    try {
      const [bl, wl] = await Promise.all([
        apiRequest('/admin/blacklist', { apiKey }),
        apiRequest('/admin/whitelist', { apiKey }),
      ]);
      setBlacklist(bl.data || []);
      setWhitelist(wl.data || []);
      setListError('');
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        signOut();
        return;
      }
      setListError(err.message || 'Failed to load IP lists.');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [apiKey, signOut]);

  const { refresh, rateLimited, currentIntervalMs } = usePolling(loadLists, {
    intervalMs: 15000,
    enabled: true,
  });

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([refresh(), refreshSystem()]);
  }, [refresh, refreshSystem]);

  const ai = system?.services?.aiEngine;
  const cfg = system?.config;

  return (
    <div>
      {rateLimited && (
        <div className="banner banner-warn" role="status">
          Rate limited (429). Admin polling slowed to every{' '}
          {Math.round(currentIntervalMs / 1000)}s.
        </div>
      )}

      {/* ── System Health Panel ── */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">System Health &amp; Configuration</h2>
          <button type="button" className="btn btn-sm" onClick={handleRefreshAll}>
            Refresh
          </button>
        </div>
        <div className="card-body">
          {!system ? (
            <div className="state-box">Loading system status…</div>
          ) : (
            <>
              <div className="health-grid">
                <div className="health-card">
                  <div className="health-card-top">
                    <strong>Gateway</strong>
                    <span className="badge badge-green">healthy</span>
                  </div>
                  <div className="small muted">
                    Uptime: {formatUptime(system.uptimeSeconds)}
                    <br />
                    Env: <span className="mono">{system.nodeEnv}</span>
                  </div>
                </div>

                <div className="health-card">
                  <div className="health-card-top">
                    <strong>Redis</strong>
                    <span className={serviceBadge(system.services?.redis?.status)}>
                      {system.services?.redis?.status || 'unknown'}
                    </span>
                  </div>
                  <div className="small muted">
                    State: <span className="mono">{system.services?.redis?.state}</span>
                  </div>
                </div>

                <div className="health-card">
                  <div className="health-card-top">
                    <strong>MongoDB</strong>
                    <span className={serviceBadge(system.services?.mongodb?.status)}>
                      {system.services?.mongodb?.status || 'unknown'}
                    </span>
                  </div>
                  <div className="small muted">
                    State: <span className="mono">{system.services?.mongodb?.state}</span>
                  </div>
                </div>

                <div className="health-card">
                  <div className="health-card-top">
                    <strong>AI Engine</strong>
                    <span className={serviceBadge(ai?.status)}>
                      {ai?.status || 'unknown'}
                    </span>
                  </div>
                  <div className="small muted">
                    Model loaded: {ai?.modelLoaded ? 'Yes' : 'No'} · Latency:{' '}
                    {ai?.latencyMs !== undefined ? `${ai.latencyMs} ms` : '—'}
                    {ai?.error && (
                      <div style={{ color: '#b91c1c', marginTop: 2 }}>
                        Error: {ai.error}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="meta-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
                <div className="meta-item">
                  <div className="meta-key">AI Risk Threshold</div>
                  <div className="meta-val mono">{cfg?.aiRiskThreshold}</div>
                </div>
                <div className="meta-item">
                  <div className="meta-key">AI Timeout</div>
                  <div className="meta-val mono">{cfg?.aiEngineTimeoutMs} ms</div>
                </div>
                <div className="meta-item">
                  <div className="meta-key">/api Rate Limit</div>
                  <div className="meta-val mono">
                    {cfg?.rateLimit?.max} req / {cfg?.rateLimit?.windowSeconds}s
                  </div>
                </div>
                <div className="meta-item">
                  <div className="meta-key">/admin Rate Limit</div>
                  <div className="meta-val mono">
                    {cfg?.adminRateLimit?.max} req / {cfg?.adminRateLimit?.windowSeconds}s
                  </div>
                </div>
                <div className="meta-item">
                  <div className="meta-key">Log Retention (TTL)</div>
                  <div className="meta-val mono">{cfg?.logRetentionDays} days</div>
                </div>
                <div className="meta-item">
                  <div className="meta-key">Normalize Endpoints</div>
                  <div className="meta-val mono">
                    {cfg?.normalizeEndpoints ? 'true' : 'false'}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Blacklist & Whitelist Management ── */}
      <IpListCard
        title="Blacklist"
        endpoint="/admin/blacklist"
        apiKey={apiKey}
        entries={blacklist}
        loading={loading}
        error={listError}
        onChanged={loadLists}
        onAuthFailure={signOut}
      />

      <IpListCard
        title="Whitelist"
        endpoint="/admin/whitelist"
        apiKey={apiKey}
        entries={whitelist}
        loading={loading}
        error={listError}
        onChanged={loadLists}
        onAuthFailure={signOut}
      />
    </div>
  );
}
