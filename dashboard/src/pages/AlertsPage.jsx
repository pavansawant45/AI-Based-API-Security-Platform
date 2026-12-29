import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, buildQuery } from '../api/client';
import Pagination from '../components/Pagination';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import {
  FEATURE_METADATA,
  formatDateTime,
  formatNumber,
  getAlertReasons,
  rangeToFromIso,
  severityBadgeClass,
} from '../utils/format';

const EMPTY_FILTERS = {
  minScore: '',
  ip: '',
  range: 'all',
};

export default function AlertsPage() {
  const { apiKey, signOut } = useAuth();
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const [alerts, setAlerts] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const loadAlerts = useCallback(async () => {
    try {
      const from = rangeToFromIso(filters.range);
      const qs = buildQuery({
        minScore: filters.minScore.trim(),
        ip: filters.ip.trim(),
        from,
        page,
        limit,
      });

      const res = await apiRequest(`/admin/alerts${qs}`, { apiKey });
      setAlerts(res.data || []);
      setPagination(res.pagination || { page, limit, total: 0, totalPages: 1 });
      setError('');
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        signOut();
        return;
      }
      setError(err.message || 'Failed to load security alerts.');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [apiKey, filters, limit, page, signOut]);

  const { refresh, rateLimited, currentIntervalMs } = usePolling(loadAlerts, {
    intervalMs: 15000,
    enabled: true,
  });

  // Fetch full detail from /admin/alerts/:id when an alert row is selected
  useEffect(() => {
    if (!selectedId) {
      setSelectedAlert(null);
      setDetailError('');
      return undefined;
    }

    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');

    apiRequest(`/admin/alerts/${selectedId}`, {
      apiKey,
      signal: controller.signal,
    })
      .then((doc) => {
        setSelectedAlert(doc);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        if (err.status === 401 || err.status === 403) {
          signOut();
          return;
        }
        setDetailError(err.message || 'Failed to load alert details.');
      })
      .finally(() => {
        setDetailLoading(false);
      });

    return () => controller.abort();
  }, [apiKey, selectedId, signOut]);

  function applyFilters(e) {
    e.preventDefault();
    setLoading(true);
    setPage(1);
    setFilters({ ...draft });
  }

  function clearFilters() {
    setLoading(true);
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPage(1);
  }

  const reasons = selectedAlert ? getAlertReasons(selectedAlert.features) : [];
  const scorePct = selectedAlert
    ? Math.min(Math.max(Number(selectedAlert.riskScore) * 100, 0), 100)
    : 0;
  const thresholdPct = selectedAlert
    ? Math.min(Math.max(Number(selectedAlert.riskThreshold) * 100, 0), 100)
    : 70;

  return (
    <div>
      {rateLimited && (
        <div className="banner banner-warn" role="status">
          Rate limited (429). Alert polling slowed to every{' '}
          {Math.round(currentIntervalMs / 1000)}s.
        </div>
      )}

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {/* ── Filters ── */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Filter Alerts</h2>
          <button type="button" className="btn btn-sm" onClick={refresh}>
            Refresh
          </button>
        </div>
        <div className="card-body">
          <form className="filter-bar" onSubmit={applyFilters}>
            <div className="filter-group compact">
              <label htmlFor="alert-min-score" className="field-label">
                Min Risk Score (0–1)
              </label>
              <input
                id="alert-min-score"
                type="number"
                step="0.05"
                min="0"
                max="1"
                className="input mono"
                placeholder="e.g. 0.7"
                value={draft.minScore}
                onChange={(e) => setDraft({ ...draft, minScore: e.target.value })}
              />
            </div>

            <div className="filter-group">
              <label htmlFor="alert-ip" className="field-label">
                IP Address
              </label>
              <input
                id="alert-ip"
                className="input mono"
                placeholder="e.g. ::ffff:172.18.0.1"
                value={draft.ip}
                onChange={(e) => setDraft({ ...draft, ip: e.target.value })}
              />
            </div>

            <div className="filter-group compact">
              <label htmlFor="alert-range" className="field-label">
                Time Range
              </label>
              <select
                id="alert-range"
                className="select"
                value={draft.range}
                onChange={(e) => setDraft({ ...draft, range: e.target.value })}
              >
                <option value="all">All alerts</option>
                <option value="1h">Last 1 hour</option>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
              </select>
            </div>

            <button type="submit" className="btn btn-primary">
              Apply
            </button>
            <button type="button" className="btn" onClick={clearFilters}>
              Reset
            </button>
          </form>
        </div>
      </div>

      {/* ── Table + Detail Panel ── */}
      <div className="alerts-layout">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Security Alerts</h2>
            <span className="small muted">Click a row to inspect features</span>
          </div>
          <div className="table-wrap">
            {loading && alerts.length === 0 ? (
              <div className="state-box">Loading alerts…</div>
            ) : alerts.length === 0 ? (
              <div className="state-box">No security alerts match the filters.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Severity</th>
                    <th>Score</th>
                    <th>IP</th>
                    <th>Endpoint</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((alert) => (
                    <tr
                      key={alert._id}
                      className={`clickable ${selectedId === alert._id ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedId(alert._id);
                        setSelectedAlert(alert);
                      }}
                    >
                      <td className="small">
                        {formatDateTime(alert.createdAt || alert.detectedAt)}
                      </td>
                      <td>
                        <span className={severityBadgeClass(alert.severity)}>
                          {alert.severity}
                        </span>
                      </td>
                      <td className="mono">
                        <strong>{Number(alert.riskScore).toFixed(3)}</strong>
                      </td>
                      <td className="mono">{alert.ip}</td>
                      <td className="mono">
                        {alert.method} {alert.endpoint}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            limit={pagination.limit}
            onPageChange={(nextPage) => {
              setLoading(true);
              setPage(nextPage);
            }}
            onLimitChange={(nextLimit) => {
              setLoading(true);
              setLimit(nextLimit);
              setPage(1);
            }}
          />
        </div>

        {/* ── Detail Panel ── */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Alert Detail</h2>
            {selectedAlert && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSelectedId(null);
                  setSelectedAlert(null);
                }}
              >
                Close
              </button>
            )}
          </div>

          <div className="card-body">
            {!selectedId && (
              <div className="state-box">
                Select any alert from the table to inspect its risk score, threshold,
                six behavioral features, and triggered reasons.
              </div>
            )}

            {detailError && (
              <div className="banner banner-error" role="alert">
                {detailError}
              </div>
            )}

            {selectedId && detailLoading && !selectedAlert && (
              <div className="state-box">Loading alert details…</div>
            )}

            {selectedAlert && (
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span className={severityBadgeClass(selectedAlert.severity)}>
                    {selectedAlert.severity}
                  </span>
                  <span className="small muted">
                    {formatDateTime(selectedAlert.createdAt || selectedAlert.detectedAt)}
                  </span>
                </div>

                {/* Risk score vs threshold */}
                <div style={{ marginTop: 14 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 13,
                      fontWeight: 600,
                    }}
                  >
                    <span>
                      Risk Score:{' '}
                      <span className="mono">
                        {Number(selectedAlert.riskScore).toFixed(4)}
                      </span>
                    </span>
                    <span className="muted">
                      Threshold:{' '}
                      <span className="mono">
                        {Number(selectedAlert.riskThreshold).toFixed(2)}
                      </span>
                    </span>
                  </div>
                  <div className="score-bar-track" aria-label="Risk score bar">
                    <div
                      className="score-bar-fill"
                      style={{
                        width: `${scorePct}%`,
                        background:
                          selectedAlert.riskScore >= 0.75 ? '#b91c1c' : '#b45309',
                      }}
                    />
                    <div
                      className="score-bar-threshold"
                      style={{ left: `${thresholdPct}%` }}
                      title={`Threshold: ${selectedAlert.riskThreshold}`}
                    />
                  </div>
                  <div className="small muted">
                    Black marker indicates the blocking threshold (
                    {Number(selectedAlert.riskThreshold).toFixed(2)}).
                  </div>
                </div>

                {/* Triggered reasons */}
                <div style={{ marginTop: 18 }}>
                  <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700 }}>
                    Detection Reasons
                  </h3>
                  <ul className="reason-list">
                    {reasons.map((reason) => (
                      <li
                        key={reason.key}
                        className={`reason-item ${reason.triggered ? 'triggered' : ''}`}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                            {reason.label}
                          </div>
                          <div className="small muted">{reason.detail}</div>
                        </div>
                        <span
                          className={`badge ${
                            reason.triggered ? 'badge-red' : 'badge-neutral'
                          }`}
                        >
                          {reason.triggered ? 'Flagged' : 'Normal'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* 6 Behavioral features */}
                <div style={{ marginTop: 18 }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700 }}>
                    Six Behavioral Features
                  </h3>
                  <div className="meta-grid">
                    {FEATURE_METADATA.map((f) => {
                      const raw = selectedAlert.features?.[f.key];
                      const display =
                        f.key === 'is_sequential_id_pattern'
                          ? Number(raw) === 1
                            ? '1 (Yes)'
                            : '0 (No)'
                          : formatNumber(raw, raw % 1 === 0 ? 0 : 1);
                      return (
                        <div key={f.key} className="meta-item">
                          <div className="meta-key">{f.label}</div>
                          <div className="meta-val mono">
                            {display}{' '}
                            {f.key !== 'is_sequential_id_pattern' && (
                              <span className="muted" style={{ fontWeight: 400 }}>
                                {f.unit}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Request metadata */}
                <div style={{ marginTop: 18 }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700 }}>
                    Request Context
                  </h3>
                  <div className="meta-grid">
                    <div className="meta-item">
                      <div className="meta-key">IP Address</div>
                      <div className="meta-val mono">{selectedAlert.ip}</div>
                    </div>
                    <div className="meta-item">
                      <div className="meta-key">User / Role</div>
                      <div className="meta-val">
                        {selectedAlert.userId || '—'}{' '}
                        {selectedAlert.userRole ? `(${selectedAlert.userRole})` : ''}
                      </div>
                    </div>
                    <div className="meta-item" style={{ gridColumn: '1 / -1' }}>
                      <div className="meta-key">Endpoint</div>
                      <div className="meta-val mono">
                        {selectedAlert.method} {selectedAlert.endpoint}
                      </div>
                    </div>
                    <div className="meta-item">
                      <div className="meta-key">AI Latency</div>
                      <div className="meta-val mono">
                        {selectedAlert.aiLatencyMs !== undefined
                          ? `${formatNumber(selectedAlert.aiLatencyMs, 2)} ms`
                          : '—'}
                      </div>
                    </div>
                    <div className="meta-item">
                      <div className="meta-key">Status</div>
                      <div className="meta-val">
                        {selectedAlert.resolved ? 'Resolved' : 'Unresolved'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
