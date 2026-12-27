/**
 * ============================================================
 * Admin Stats & System Health Service
 * ============================================================
 * Encapsulates efficient MongoDB aggregations and health checks
 * used by the /admin API endpoints (Phase 3 Step A).
 *
 * Designed for modest hardware (dual-core i3, 8 GB RAM):
 *   - Uses single-pass MongoDB aggregations on indexed fields
 *   - Caps time ranges and timeseries bucket counts
 *   - Uses short timeouts for AI engine /health probes
 * ============================================================
 */

const axios = require('axios');
const mongoose = require('mongoose');
const config = require('../config/index');
const redisClient = require('../config/redis');
const RequestLog = require('../models/RequestLog');
const SecurityAlert = require('../models/SecurityAlert');
const BlacklistEntry = require('../models/BlacklistEntry');

// Limits to protect small hosts from runaway aggregation queries
const MAX_RANGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_BUCKETS = 500;

// Threat level thresholds based on blocks in the last 60 minutes
const THREAT_ELEVATED_MIN_BLOCKS = 5;
const THREAT_HIGH_MIN_BLOCKS = 20;

const DURATION_UNITS_MS = {
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/**
 * Parse a compact duration string like "5m", "24h", "7d" into ms.
 *
 * @param {string} value - Duration string
 * @returns {number|null} Milliseconds, or null if invalid
 */
function parseDurationMs(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)([mhd])$/i.exec(value.trim());
  if (!match) return null;

  const amount = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  if (amount <= 0) return null;

  return amount * DURATION_UNITS_MS[unit];
}

/**
 * Map last-hour block count to a simple threat level label.
 *
 * @param {number} blocksLastHour
 * @returns {'low'|'elevated'|'high'}
 */
function computeThreatLevel(blocksLastHour) {
  if (blocksLastHour >= THREAT_HIGH_MIN_BLOCKS) return 'high';
  if (blocksLastHour >= THREAT_ELEVATED_MIN_BLOCKS) return 'elevated';
  return 'low';
}

/**
 * Compute overview statistics for the dashboard header cards.
 *
 * @param {string} [rangeStr='24h'] - Lookback window (e.g., 1h, 24h, 7d)
 * @returns {Promise<object>}
 */
async function getOverviewStats(rangeStr = '24h') {
  const rangeMs = parseDurationMs(rangeStr);
  if (!rangeMs || rangeMs > MAX_RANGE_MS) {
    const err = new Error('Invalid range parameter. Use a format like 15m, 1h, 24h, or 7d (max 30d).');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  const from = new Date(now.getTime() - rangeMs);
  const oneHourAgo = new Date(now.getTime() - DURATION_UNITS_MS.h);

  const [
    requestAgg,
    alertAgg,
    activeBlacklist,
    aiBlocksLastHour,
    blocked403LastHour,
  ] = await Promise.all([
    // Single-pass aggregation on request_logs (uses timestamp index)
    RequestLog.aggregate([
      { $match: { timestamp: { $gte: from, $lte: now } } },
      {
        $group: {
          _id: null,
          totalRequests: { $sum: 1 },
          status2xx: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$statusCode', 200] }, { $lt: ['$statusCode', 300] }] },
                1,
                0,
              ],
            },
          },
          status4xx: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$statusCode', 400] }, { $lt: ['$statusCode', 500] }] },
                1,
                0,
              ],
            },
          },
          blocked403: {
            $sum: { $cond: [{ $eq: ['$statusCode', 403] }, 1, 0] },
          },
          rateLimited429: {
            $sum: { $cond: [{ $eq: ['$statusCode', 429] }, 1, 0] },
          },
          status5xx: {
            $sum: { $cond: [{ $gte: ['$statusCode', 500] }, 1, 0] },
          },
          avgResponseTimeMs: { $avg: '$responseTimeMs' },
        },
      },
    ]),

    // Single-pass aggregation on security_alerts (uses createdAt index)
    SecurityAlert.aggregate([
      { $match: { createdAt: { $gte: from, $lte: now } } },
      {
        $group: {
          _id: null,
          aiBlocks: { $sum: 1 },
          avgAiLatencyMs: { $avg: '$aiLatencyMs' },
        },
      },
    ]),

    // Active blacklist entries (permanent or not yet expired)
    BlacklistEntry.countDocuments({
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }),

    // Last-hour block counts for threat level calculation
    SecurityAlert.countDocuments({ createdAt: { $gte: oneHourAgo, $lte: now } }),
    RequestLog.countDocuments({
      timestamp: { $gte: oneHourAgo, $lte: now },
      statusCode: 403,
    }),
  ]);

  const reqStats = requestAgg[0] || {
    totalRequests: 0,
    status2xx: 0,
    status4xx: 0,
    blocked403: 0,
    rateLimited429: 0,
    status5xx: 0,
    avgResponseTimeMs: null,
  };

  const alertStats = alertAgg[0] || {
    aiBlocks: 0,
    avgAiLatencyMs: null,
  };

  // Use the higher of AI alerts or 403 responses in the last hour so both
  // AI blocks and blacklist blocks contribute to the threat level.
  const blocksLastHour = Math.max(aiBlocksLastHour, blocked403LastHour);

  return {
    range: rangeStr,
    from: from.toISOString(),
    to: now.toISOString(),
    totalRequests: reqStats.totalRequests,
    statusCounts: {
      '2xx': reqStats.status2xx,
      '4xx': reqStats.status4xx, // includes 403 and 429
      '403': reqStats.blocked403,
      '429': reqStats.rateLimited429,
      '5xx': reqStats.status5xx,
    },
    aiBlocks: alertStats.aiBlocks,
    activeBlacklist,
    avgAiLatencyMs:
      alertStats.avgAiLatencyMs !== null && alertStats.avgAiLatencyMs !== undefined
        ? Math.round(alertStats.avgAiLatencyMs * 100) / 100
        : null,
    avgResponseTimeMs:
      reqStats.avgResponseTimeMs !== null && reqStats.avgResponseTimeMs !== undefined
        ? Math.round(reqStats.avgResponseTimeMs * 100) / 100
        : null,
    threatLevel: computeThreatLevel(blocksLastHour),
    threatMeta: {
      window: '1h',
      blocksLastHour,
      aiBlocksLastHour,
      blocked403LastHour,
      thresholds: {
        low: `< ${THREAT_ELEVATED_MIN_BLOCKS}`,
        elevated: `${THREAT_ELEVATED_MIN_BLOCKS}–${THREAT_HIGH_MIN_BLOCKS - 1}`,
        high: `>= ${THREAT_HIGH_MIN_BLOCKS}`,
      },
    },
  };
}

/**
 * Compute bucketed request and block counts over time via MongoDB aggregation.
 *
 * @param {string} [rangeStr='24h'] - Lookback window
 * @param {string} [bucketStr='5m'] - Bucket width (e.g., 1m, 5m, 15m, 1h)
 * @returns {Promise<object>}
 */
async function getTimeseriesStats(rangeStr = '24h', bucketStr = '5m') {
  const rangeMs = parseDurationMs(rangeStr);
  const bucketMs = parseDurationMs(bucketStr);

  if (!rangeMs || rangeMs > MAX_RANGE_MS) {
    const err = new Error('Invalid range parameter. Use a format like 15m, 1h, 24h, or 7d (max 30d).');
    err.statusCode = 400;
    throw err;
  }

  if (!bucketMs) {
    const err = new Error('Invalid bucket parameter. Use a format like 1m, 5m, 15m, 30m, 1h, or 1d.');
    err.statusCode = 400;
    throw err;
  }

  const estimatedBuckets = Math.ceil(rangeMs / bucketMs);
  if (estimatedBuckets > MAX_BUCKETS) {
    const err = new Error(
      `Requested range/bucket produces ${estimatedBuckets} buckets (max ${MAX_BUCKETS}). Use a larger bucket size.`
    );
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  const from = new Date(now.getTime() - rangeMs);

  // Align bucket boundaries to exact multiples of bucketMs
  const startBucketMs = Math.floor(from.getTime() / bucketMs) * bucketMs;
  const endBucketMs = Math.floor(now.getTime() / bucketMs) * bucketMs;

  const rows = await RequestLog.aggregate([
    { $match: { timestamp: { $gte: new Date(startBucketMs), $lte: now } } },
    {
      $group: {
        _id: {
          $subtract: [
            { $toLong: '$timestamp' },
            { $mod: [{ $toLong: '$timestamp' }, bucketMs] },
          ],
        },
        total: { $sum: 1 },
        blocked: {
          $sum: { $cond: [{ $in: ['$statusCode', [403, 429]] }, 1, 0] },
        },
        blocked403: {
          $sum: { $cond: [{ $eq: ['$statusCode', 403] }, 1, 0] },
        },
        rateLimited429: {
          $sum: { $cond: [{ $eq: ['$statusCode', 429] }, 1, 0] },
        },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const byBucket = new Map(rows.map((row) => [row._id, row]));
  const buckets = [];

  // Zero-fill empty buckets so charts render a continuous timeline
  for (let t = startBucketMs; t <= endBucketMs; t += bucketMs) {
    const row = byBucket.get(t);
    buckets.push({
      timestamp: new Date(t).toISOString(),
      total: row ? row.total : 0,
      blocked: row ? row.blocked : 0,
      blocked403: row ? row.blocked403 : 0,
      rateLimited429: row ? row.rateLimited429 : 0,
    });
  }

  return {
    range: rangeStr,
    bucket: bucketStr,
    bucketMs,
    from: new Date(startBucketMs).toISOString(),
    to: now.toISOString(),
    points: buckets,
  };
}

/**
 * Probe the AI engine /health endpoint with a short timeout.
 * Never throws — returns status details for GET /admin/system.
 *
 * @returns {Promise<object>}
 */
async function probeAiEngineHealth() {
  const healthUrl = `${config.aiEngine.url}/health`;
  const timeoutMs = Math.min(Math.max(config.aiEngine.timeoutMs, 500), 1500);
  const start = Date.now();

  try {
    const response = await axios.get(healthUrl, {
      timeout: timeoutMs,
      validateStatus: () => true,
    });
    const latencyMs = Date.now() - start;

    if (response.status >= 200 && response.status < 300) {
      return {
        status: response.data?.status || 'healthy',
        modelLoaded: Boolean(response.data?.model_loaded),
        url: config.aiEngine.url,
        latencyMs,
        error: response.data?.error || null,
      };
    }

    return {
      status: 'unhealthy',
      modelLoaded: false,
      url: config.aiEngine.url,
      latencyMs,
      error: `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      status: 'unreachable',
      modelLoaded: false,
      url: config.aiEngine.url,
      latencyMs: Date.now() - start,
      error: err.code || err.message,
    };
  }
}

/**
 * Gather gateway uptime, dependency health, and key runtime config.
 *
 * @returns {Promise<object>}
 */
async function getSystemStatus() {
  const mongoStates = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  const mongoReadyState = mongoose.connection.readyState;
  const mongoStatus = mongoReadyState === 1 ? 'connected' : 'disconnected';
  const redisStatus = redisClient.status === 'ready' ? 'connected' : 'disconnected';

  const aiEngine = await probeAiEngineHealth();

  return {
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    nodeEnv: config.nodeEnv,
    services: {
      mongodb: {
        status: mongoStatus,
        state: mongoStates[mongoReadyState] || 'unknown',
      },
      redis: {
        status: redisStatus,
        state: redisClient.status || 'unknown',
      },
      aiEngine,
    },
    config: {
      aiRiskThreshold: config.aiEngine.riskThreshold,
      aiEngineTimeoutMs: config.aiEngine.timeoutMs,
      rateLimit: config.rateLimit,
      adminRateLimit: config.adminRateLimit,
      normalizeEndpoints: config.normalizeEndpoints,
      logRetentionDays: config.logRetentionDays,
      dashboardOrigin: config.dashboardOrigin,
    },
  };
}

module.exports = {
  getOverviewStats,
  getTimeseriesStats,
  getSystemStatus,
  parseDurationMs,
};
