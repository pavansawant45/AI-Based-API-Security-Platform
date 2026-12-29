/**
 * Shared formatting and domain helpers for the security dashboard.
 */

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatChartTime(iso, range) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (range === '7d') {
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
    });
  }
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatUptime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatNumber(val, decimals = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Convert a compact time-range preset ("15m", "1h", "6h", "24h", "7d")
 * into an ISO `from` timestamp string. Returns '' for "all".
 */
export function rangeToFromIso(range) {
  const mapMs = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
  };
  const ms = mapMs[range];
  if (!ms) return '';
  return new Date(Date.now() - ms).toISOString();
}

/**
 * Classify an HTTP status code into a CSS badge tone.
 */
export function statusBadgeClass(code) {
  if (code === 403 || code >= 500) return 'badge badge-red';
  if (code === 429 || (code >= 400 && code < 500)) return 'badge badge-amber';
  if (code >= 200 && code < 300) return 'badge badge-green';
  return 'badge badge-neutral';
}

export function severityBadgeClass(severity) {
  if (severity === 'critical' || severity === 'high') return 'badge badge-red';
  if (severity === 'medium') return 'badge badge-amber';
  return 'badge badge-neutral';
}

export function threatBadgeClass(level) {
  if (level === 'high') return 'badge badge-red';
  if (level === 'elevated') return 'badge badge-amber';
  return 'badge badge-green';
}

/**
 * Mirror the gateway's reason flags (gateway/src/middleware/aiThreatCheck.js)
 * so the Alerts detail panel explains why the Isolation Forest score was flagged.
 */
export function getAlertReasons(features = {}) {
  return [
    {
      key: 'high_request_rate',
      label: 'High request rate',
      detail: `${formatNumber(features.requests_per_minute)} req/min (flag > 100)`,
      triggered: Number(features.requests_per_minute) > 100,
    },
    {
      key: 'excessive_endpoints',
      label: 'Many endpoints accessed',
      detail: `${formatNumber(features.unique_endpoints_accessed_last_5min)} unique in 5m (flag > 10)`,
      triggered: Number(features.unique_endpoints_accessed_last_5min) > 10,
    },
    {
      key: 'auth_failures',
      label: 'Failed logins',
      detail: `${formatNumber(features.failed_auth_count_last_5min)} failures in 5m (flag > 5)`,
      triggered: Number(features.failed_auth_count_last_5min) > 5,
    },
    {
      key: 'sequential_id_probing',
      label: 'Sequential IDs',
      detail:
        Number(features.is_sequential_id_pattern) === 1
          ? 'Consecutive resource ID probing detected'
          : 'No sequential ID pattern detected',
      triggered: Number(features.is_sequential_id_pattern) === 1,
    },
  ];
}

export const FEATURE_METADATA = [
  {
    key: 'requests_per_minute',
    label: 'Requests / minute',
    unit: 'req/min',
  },
  {
    key: 'unique_endpoints_accessed_last_5min',
    label: 'Unique endpoints (5 min)',
    unit: 'paths',
  },
  {
    key: 'failed_auth_count_last_5min',
    label: 'Failed auth count (5 min)',
    unit: 'fails',
  },
  {
    key: 'avg_payload_size_bytes',
    label: 'Avg payload size',
    unit: 'bytes',
  },
  {
    key: 'time_since_last_request_ms',
    label: 'Time since last request',
    unit: 'ms',
  },
  {
    key: 'is_sequential_id_pattern',
    label: 'Sequential ID pattern',
    unit: 'flag',
  },
];
