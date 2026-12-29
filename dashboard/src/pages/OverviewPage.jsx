import React, { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import {
  formatChartTime,
  formatDateTime,
  formatNumber,
  severityBadgeClass,
  threatBadgeClass,
} from '../utils/format';

const RANGE_OPTIONS = [
  { value: '1h', label: '1h', bucket: '5m' },
  { value: '24h', label: '24h', bucket: '15m' },
  { value: '7d', label: '7d', bucket: '2h' },
];

export default function OverviewPage() {
  const { apiKey, signOut } = useAuth();
  const [range, setRange] = useState('24h');
  const [overview, setOverview] = useState(null);
  const [series, setSeries] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const selectedRange =
    RANGE_OPTIONS.find((opt) => opt.value === range) || RANGE_OPTIONS[1];

  const loadOverview = useCallback(async () => {
    try {
      const [ov, ts, al] = await Promise.all([
        apiRequest(`/admin/stats/overview?range=${selectedRange.value}`, { apiKey }),
        apiRequest(
          `/admin/stats/timeseries?range=${selectedRange.value}&bucket=${selectedRange.bucket}`,
          { apiKey }
        ),
        apiRequest('/admin/alerts?page=1&limit=5', { apiKey }),
      ]);

      setOverview(ov);
      setSeries(
        (ts.points || []).map((pt) => ({
          ...pt,
          label: formatChartTime(pt.timestamp, selectedRange.value),
        }))
      );
      setAlerts(al.data || []);
      setError('');
      setLastUpdated(new Date());
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        signOut();
        return;
      }
      setError(err.message || 'Failed to load overview metrics.');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [apiKey, selectedRange.bucket, selectedRange.value, signOut]);

  const { refresh, rateLimited, currentIntervalMs } = usePolling(loadOverview, {
    intervalMs: 10000,
    enabled: true,
  });

  const threatLevel = overview?.threatLevel || 'low';

  return (
    <div>
      {rateLimited && (
        <div className="banner banner-warn" role="status">
          Rate limited (429). Overview polling slowed to every{' '}
          {Math.round(currentIntervalMs / 1000)}s.
        </div>
      )}

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div className="small muted">
          {lastUpdated
            ? `Last updated: ${lastUpdated.toLocaleTimeString()} (auto-refreshes every ${Math.round(currentIntervalMs / 1000)}s)`
            : 'Loading latest telemetry…'}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="btn-group" role="group" aria-label="Time range">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={range === opt.value ? 'active' : ''}
                onClick={() => {
                  setLoading(true);
                  setRange(opt.value);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button type="button" className="btn btn-sm" onClick={refresh}>
            Refresh
          </button>
        </div>
      </div>

      {/* ── KPI Cards ── */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Requests ({range})</div>
          <div className="kpi-value">
            {overview ? formatNumber(overview.totalRequests) : '—'}
          </div>
          <div className="kpi-sub">
            2xx: {formatNumber(overview?.statusCounts?.['2xx'] ?? 0)} · 4xx:{' '}
            {formatNumber(overview?.statusCounts?.['4xx'] ?? 0)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Blocked by AI ({range})</div>
          <div className={`kpi-value ${overview?.aiBlocks > 0 ? 'red' : ''}`}>
            {overview ? formatNumber(overview.aiBlocks) : '—'}
          </div>
          <div className="kpi-sub">
            403 responses: {formatNumber(overview?.statusCounts?.['403'] ?? 0)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Rate-Limited (429)</div>
          <div
            className={`kpi-value ${
              (overview?.statusCounts?.['429'] ?? 0) > 0 ? 'amber' : ''
            }`}
          >
            {overview ? formatNumber(overview.statusCounts?.['429'] ?? 0) : '—'}
          </div>
          <div className="kpi-sub">
            5xx errors: {formatNumber(overview?.statusCounts?.['5xx'] ?? 0)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Active Blacklist</div>
          <div className="kpi-value">
            {overview ? formatNumber(overview.activeBlacklist) : '—'}
          </div>
          <div className="kpi-sub">
            <Link to="/admin">Manage IP lists</Link>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Avg AI Latency</div>
          <div className="kpi-value">
            {overview?.avgAiLatencyMs !== null && overview?.avgAiLatencyMs !== undefined
              ? `${formatNumber(overview.avgAiLatencyMs, 1)} ms`
              : '—'}
          </div>
          <div className="kpi-sub">
            Gateway avg:{' '}
            {overview?.avgResponseTimeMs !== null &&
            overview?.avgResponseTimeMs !== undefined
              ? `${formatNumber(overview.avgResponseTimeMs, 1)} ms`
              : '—'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Threat Level (1h)</div>
          <div style={{ marginTop: 10 }}>
            <span
              className={threatBadgeClass(threatLevel)}
              style={{ fontSize: 14, padding: '5px 12px' }}
            >
              {overview ? threatLevel : '—'}
            </span>
          </div>
          <div className="kpi-sub" style={{ marginTop: 8 }}>
            {overview
              ? `${overview.threatMeta?.blocksLastHour ?? 0} blocks in last hour`
              : 'Calculating…'}
          </div>
        </div>
      </div>

      {/* ── Timeseries Chart ── */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            Requests &amp; Blocked Traffic ({selectedRange.value},{' '}
            {selectedRange.bucket} buckets)
          </h2>
        </div>
        <div className="card-body">
          {loading && series.length === 0 ? (
            <div className="state-box">Loading traffic chart…</div>
          ) : series.length === 0 ? (
            <div className="state-box">No traffic data available for this range.</div>
          ) : (
            <div style={{ width: '100%', height: 290 }}>
              <ResponsiveContainer>
                <LineChart
                  data={series}
                  margin={{ top: 8, right: 20, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e9f0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#556377' }}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#556377' }}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 6,
                      borderColor: '#dfe5ec',
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line
                    type="monotone"
                    dataKey="total"
                    name="Total Requests"
                    stroke="#1d4ed8"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="blocked"
                    name="Blocked (403 / 429)"
                    stroke="#b91c1c"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* ── Latest 5 Alerts ── */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Latest 5 Security Alerts</h2>
          <Link to="/alerts" className="small">
            View all alerts →
          </Link>
        </div>
        <div className="table-wrap">
          {loading && alerts.length === 0 ? (
            <div className="state-box">Loading latest alerts…</div>
          ) : alerts.length === 0 ? (
            <div className="state-box">No security alerts recorded yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Severity</th>
                  <th>IP</th>
                  <th>Endpoint</th>
                  <th>Risk Score</th>
                  <th>User</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => (
                  <tr key={alert._id}>
                    <td className="small">{formatDateTime(alert.createdAt || alert.detectedAt)}</td>
                    <td>
                      <span className={severityBadgeClass(alert.severity)}>
                        {alert.severity}
                      </span>
                    </td>
                    <td className="mono">{alert.ip}</td>
                    <td className="mono">
                      {alert.method} {alert.endpoint}
                    </td>
                    <td className="mono">
                      <strong>{Number(alert.riskScore).toFixed(3)}</strong>
                    </td>
                    <td className="small">
                      {alert.userId || <span className="muted">—</span>}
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
