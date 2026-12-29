import React, { useCallback, useState } from 'react';
import { apiRequest, buildQuery } from '../api/client';
import Pagination from '../components/Pagination';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import {
  formatDateTime,
  formatNumber,
  rangeToFromIso,
  statusBadgeClass,
} from '../utils/format';

const EMPTY_FILTERS = {
  ip: '',
  endpoint: '',
  status: '',
  range: '24h',
};

export default function TrafficPage() {
  const { apiKey, signOut } = useAuth();
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [pollingEnabled, setPollingEnabled] = useState(true);

  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadTraffic = useCallback(async () => {
    try {
      const from = rangeToFromIso(filters.range);
      const qs = buildQuery({
        ip: filters.ip.trim(),
        endpoint: filters.endpoint.trim(),
        status: filters.status.trim(),
        from,
        page,
        limit,
      });

      const res = await apiRequest(`/admin/traffic${qs}`, { apiKey });
      setRows(res.data || []);
      setPagination(res.pagination || { page, limit, total: 0, totalPages: 1 });
      setError('');
      setLastUpdated(new Date());
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        signOut();
        return;
      }
      setError(err.message || 'Failed to load traffic logs.');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [apiKey, filters, limit, page, signOut]);

  const { refresh, rateLimited, currentIntervalMs } = usePolling(loadTraffic, {
    intervalMs: 10000,
    enabled: pollingEnabled,
  });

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

  return (
    <div>
      {rateLimited && (
        <div className="banner banner-warn" role="status">
          Rate limited (429). Traffic polling slowed to every{' '}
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
          <h2 className="card-title">Filters &amp; Live Polling</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="small muted">
              {pollingEnabled
                ? `Polling every ${Math.round(currentIntervalMs / 1000)}s`
                : 'Polling paused'}
              {lastUpdated ? ` · Updated ${lastUpdated.toLocaleTimeString()}` : ''}
            </span>
            <button
              type="button"
              className={`btn btn-sm ${pollingEnabled ? '' : 'btn-primary'}`}
              onClick={() => setPollingEnabled((v) => !v)}
            >
              {pollingEnabled ? 'Pause' : 'Resume'}
            </button>
            <button type="button" className="btn btn-sm" onClick={refresh}>
              Refresh
            </button>
          </div>
        </div>

        <div className="card-body">
          <form className="filter-bar" onSubmit={applyFilters}>
            <div className="filter-group">
              <label htmlFor="traffic-ip" className="field-label">
                IP Address
              </label>
              <input
                id="traffic-ip"
                className="input mono"
                placeholder="e.g. ::ffff:172.18.0.1"
                value={draft.ip}
                onChange={(e) => setDraft({ ...draft, ip: e.target.value })}
              />
            </div>

            <div className="filter-group">
              <label htmlFor="traffic-endpoint" className="field-label">
                Endpoint contains
              </label>
              <input
                id="traffic-endpoint"
                className="input mono"
                placeholder="e.g. /api/users"
                value={draft.endpoint}
                onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
              />
            </div>

            <div className="filter-group compact">
              <label htmlFor="traffic-status" className="field-label">
                Status Code
              </label>
              <input
                id="traffic-status"
                type="number"
                min="100"
                max="599"
                className="input mono"
                placeholder="e.g. 403"
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value })}
              />
            </div>

            <div className="filter-group compact">
              <label htmlFor="traffic-range" className="field-label">
                Time Range
              </label>
              <select
                id="traffic-range"
                className="select"
                value={draft.range}
                onChange={(e) => setDraft({ ...draft, range: e.target.value })}
              >
                <option value="15m">Last 15 min</option>
                <option value="1h">Last 1 hour</option>
                <option value="6h">Last 6 hours</option>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="all">All stored</option>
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

      {/* ── Traffic Table ── */}
      <div className="card">
        <div className="table-wrap">
          {loading && rows.length === 0 ? (
            <div className="state-box">Loading traffic logs…</div>
          ) : rows.length === 0 ? (
            <div className="state-box">No traffic logs match the current filters.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Method</th>
                  <th>Endpoint</th>
                  <th>IP</th>
                  <th>Status</th>
                  <th>Latency</th>
                  <th>User / Role</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row._id}>
                    <td className="small">{formatDateTime(row.timestamp)}</td>
                    <td className="mono">{row.method}</td>
                    <td>
                      <div className="mono">{row.endpoint}</div>
                      {row.endpointNormalized &&
                        row.endpointNormalized !== row.endpoint && (
                          <div className="endpoint-sub">
                            norm: {row.endpointNormalized}
                          </div>
                        )}
                    </td>
                    <td className="mono">{row.ip}</td>
                    <td>
                      <span className={statusBadgeClass(row.statusCode)}>
                        {row.statusCode ?? '—'}
                      </span>
                    </td>
                    <td className="mono small">
                      {row.responseTimeMs !== undefined && row.responseTimeMs !== null
                        ? `${formatNumber(row.responseTimeMs, 1)} ms`
                        : '—'}
                    </td>
                    <td className="small">
                      {row.userId ? (
                        <>
                          {row.userId}{' '}
                          <span className="muted">({row.userRole || 'user'})</span>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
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
    </div>
  );
}
