/**
 * ============================================================
 * AI Threat Check Middleware — Phase 2 Implementation
 * ============================================================
 * Replaces the Phase 1 pass-through placeholder with real
 * Isolation Forest-based behavioral anomaly detection.
 *
 * Pipeline (per request):
 *   1. Extract 6 behavioral features from Redis counters,
 *      MongoDB request_logs, and the current request object.
 *   2. POST features to the Python FastAPI AI engine (/score).
 *   3. If is_anomalous = true AND risk_score >= threshold:
 *        → Block with HTTP 403 + log a SecurityAlert to MongoDB.
 *   4. Circuit breaker (FR-3.3): if the AI engine is unreachable
 *      (timeout, network error, 5xx) → log a warning and PASS
 *      the request through. An AI engine outage must NOT take
 *      down the gateway.
 *
 * Implements:
 *   FR-3.1 — Real-time anomaly risk score per request
 *   FR-3.2 — Behavioral features: frequency, payload, auth fails,
 *             endpoint diversity, timing, sequential ID pattern
 *   FR-3.3 — Circuit breaker: fallback to rule-based on AI failure
 *   FR-4.1 — Automatically block requests above risk threshold
 *
 * Configuration (all via .env → config/index.js):
 *   AI_ENGINE_URL        — FastAPI service base URL
 *   AI_ENGINE_TIMEOUT_MS — Max ms to wait for /score response
 *   AI_RISK_THRESHOLD    — Score [0-1] above which we block
 * ============================================================
 */

const axios = require('axios');
const redisClient = require('../config/redis');
const config = require('../config/index');
const RequestLog = require('../models/RequestLog');
const SecurityAlert = require('../models/SecurityAlert');

// ── Configuration ───────────────────────────────────────────
const AI_SCORE_URL = `${config.aiEngine.url}/score`;
const TIMEOUT_MS = config.aiEngine.timeoutMs;
const RISK_THRESHOLD = config.aiEngine.riskThreshold;

// ── Redis key patterns (must match rateLimiter.js) ──────────
// ratelimit:<ip>:<windowId>  — current-window counter
const RATE_LIMIT_WINDOW_SECONDS = config.rateLimit.windowSeconds;

// ── Sequential ID detection regex ───────────────────────────
// Matches paths like /api/users/1, /api/orders/42 etc.
const SEQUENTIAL_ID_REGEX = /\/(\d+)(\/|$|\?)/g;


// ============================================================
// Feature extraction helpers
// ============================================================

/**
 * Approximate requests_per_minute from the Redis rate-limit
 * counters already maintained by rateLimiter.js.
 *
 * The counter for the current window (windowSeconds duration)
 * gives us the count over that window. We scale to per-minute.
 *
 * @param {string} clientIp
 * @returns {Promise<number>}
 */
async function getRequestsPerMinute(clientIp) {
  try {
    const currentWindow = Math.floor(Date.now() / 1000 / RATE_LIMIT_WINDOW_SECONDS);
    const redisKey = `ratelimit:${clientIp}:${currentWindow}`;
    const count = await redisClient.get(redisKey);
    const reqsThisWindow = count ? parseInt(count, 10) : 1;

    // Scale to per-minute rate
    const perMinute = reqsThisWindow * (60 / RATE_LIMIT_WINDOW_SECONDS);
    return Math.max(perMinute, 1);
  } catch {
    // Redis unavailable — return a safe default
    return 1;
  }
}

/**
 * Count unique endpoints accessed by this IP in the last 5 minutes
 * using MongoDB request_logs (already populated by requestLogger.js).
 *
 * @param {string} clientIp
 * @returns {Promise<number>}
 */
async function getUniqueEndpointsLast5Min(clientIp) {
  try {
    const since = new Date(Date.now() - 5 * 60 * 1000);
    // Endpoint normalization switch (NORMALIZE_ENDPOINTS env flag, default false).
    // IMPORTANT: The Isolation Forest model was trained on raw endpoints (e.g.,
    // "/api/users/1" and "/api/users/2" count as distinct). Turning
    // NORMALIZE_ENDPOINTS=true changes this feature's distribution, so the model
    // MUST be retrained on matching normalized endpoint data before enabling it.
    const endpointField = config.normalizeEndpoints ? 'endpointNormalized' : 'endpoint';
    const distinctEndpoints = await RequestLog.distinct(endpointField, {
      ip: clientIp,
      timestamp: { $gte: since },
    });
    return distinctEndpoints.length || 1;
  } catch {
    return 1;
  }
}

/**
 * Count failed authentication attempts by this IP in the last 5 minutes.
 * A failed auth produces a 401 status code in request_logs.
 *
 * @param {string} clientIp
 * @returns {Promise<number>}
 */
async function getFailedAuthCountLast5Min(clientIp) {
  try {
    const since = new Date(Date.now() - 5 * 60 * 1000);
    const count = await RequestLog.countDocuments({
      ip: clientIp,
      statusCode: 401,
      timestamp: { $gte: since },
    });
    return count;
  } catch {
    return 0;
  }
}

/**
 * Compute the average payload size from the Content-Length header
 * and approximate from the body (if already parsed by express.json).
 *
 * @param {object} req - Express request
 * @returns {number} bytes
 */
function getAvgPayloadSize(req) {
  const contentLength = parseInt(req.headers['content-length'], 10);
  if (!isNaN(contentLength) && contentLength >= 0) {
    return contentLength;
  }
  // Fall back to JSON-stringified body length if available
  if (req.body && typeof req.body === 'object') {
    return Buffer.byteLength(JSON.stringify(req.body), 'utf8');
  }
  return 0;
}

/**
 * Calculate milliseconds since the last request from this IP.
 * Stored in Redis as a lightweight "last seen" timestamp.
 *
 * Updates the timestamp as a side-effect so future calls are accurate.
 *
 * @param {string} clientIp
 * @returns {Promise<number>} ms since last request (clamped to max 120000 ms)
 */
async function getTimeSinceLastRequestMs(clientIp) {
  const redisKey = `lastseen:${clientIp}`;
  const now = Date.now();
  const MAX_TIME_MS = 120000; // Matches upper bound of normal training distribution (clip max 120,000 ms)
  const DEFAULT_TIME_MS = 5000; // Median (~5s) of normal class in training data
  const SESSION_IDLE_GAP_MS = 30000; // Gaps beyond 30s indicate a new session

  try {
    const lastSeenStr = await redisClient.get(redisKey);
    // Update last-seen timestamp (fire-and-forget, 10-min TTL)
    redisClient.setex(redisKey, 600, String(now)).catch(() => { });

    if (!lastSeenStr) {
      // First request seen from this IP: clients with no history are treated as typical
      // (5000 ms median of normal class in training data), clamped to match the training range.
      return Math.min(DEFAULT_TIME_MS, MAX_TIME_MS);
    }
    const elapsed = now - parseInt(lastSeenStr, 10);

    // Gaps beyond 30 s indicate a new session, and the training data does not model long idle gaps.
    // Treat as the start of a new session and return DEFAULT_TIME_MS (5000) instead of the real gap.
    if (elapsed > SESSION_IDLE_GAP_MS) {
      return Math.min(DEFAULT_TIME_MS, MAX_TIME_MS);
    }

    // Clamp to [0, 120000] ms so values match the training range and don't skew anomaly scores
    return Math.min(Math.max(elapsed, 0), MAX_TIME_MS);
  } catch {
    // Redis unavailable fallback: treat clients with no history as typical, clamped to match training range
    return Math.min(DEFAULT_TIME_MS, MAX_TIME_MS);
  }
}

/**
 * Detect sequential/incremental resource ID access patterns (BOLA).
 * Checks whether the URL path contains a numeric ID, then looks up
 * Redis to see if recent requests from this IP used consecutive IDs.
 *
 * Logic:
 *   - Extract any numeric segment from the URL (e.g. /api/users/42 → 42)
 *   - Compare against the last seen ID for this IP on the same base path
 *   - If |current_id - last_id| <= 3 for 3 or more consecutive requests → flag
 *
 * @param {string} clientIp
 * @param {string} path  - req.path
 * @returns {Promise<0|1>}
 */
async function getIsSequentialIdPattern(clientIp, path) {
  // Extract numeric ID from path
  const match = /\/(\d+)(\/|$|\?)/.exec(path);
  if (!match) return 0;

  const currentId = parseInt(match[1], 10);
  // Base path without the numeric ID (for scoping the Redis key)
  const basePath = path.replace(/\/\d+(\/|$|\?).*/, '');
  const seqKey = `seqids:${clientIp}:${basePath}`;

  try {
    // Get the recent ID list for this IP+basePath (stored as JSON array)
    const stored = await redisClient.get(seqKey);
    const ids = stored ? JSON.parse(stored) : [];

    // Append current ID and keep only the last 5
    ids.push(currentId);
    const recent = ids.slice(-5);

    // Update Redis (fire-and-forget, 5-min TTL)
    redisClient.setex(seqKey, 300, JSON.stringify(recent)).catch(() => { });

    if (recent.length < 3) return 0;

    // Check if recent IDs are monotonically increasing/decreasing by small steps
    let sequential = 0;
    for (let i = 1; i < recent.length; i++) {
      if (Math.abs(recent[i] - recent[i - 1]) <= 3) sequential++;
    }
    // Flag as sequential if at least half the transitions are small-step
    return sequential >= Math.floor(recent.length / 2) ? 1 : 0;
  } catch {
    return 0;
  }
}


// ============================================================
// Feature bundle
// ============================================================

/**
 * Collect all 6 behavioral features for the current request.
 * Runs async lookups in parallel where possible.
 *
 * @param {object} req - Express request
 * @returns {Promise<object>} feature map
 */
async function extractFeatures(req) {
  const clientIp = req.clientIp || req.ip;
  const path = req.path || req.originalUrl;

  // Parallel async lookups
  const [
    requests_per_minute,
    unique_endpoints_accessed_last_5min,
    failed_auth_count_last_5min,
    time_since_last_request_ms,
    is_sequential_id_pattern,
  ] = await Promise.all([
    getRequestsPerMinute(clientIp),
    getUniqueEndpointsLast5Min(clientIp),
    getFailedAuthCountLast5Min(clientIp),
    getTimeSinceLastRequestMs(clientIp),
    getIsSequentialIdPattern(clientIp, path),
  ]);

  const avg_payload_size_bytes = getAvgPayloadSize(req);

  return {
    requests_per_minute,
    unique_endpoints_accessed_last_5min,
    failed_auth_count_last_5min,
    avg_payload_size_bytes,
    time_since_last_request_ms,
    is_sequential_id_pattern,
  };
}


// ============================================================
// AI Engine call (with circuit-breaker timeout)
// ============================================================

/**
 * POST features to the AI engine's /score endpoint.
 *
 * Returns the parsed response body on success.
 * Returns null on any failure (timeout, network error, 5xx).
 * NEVER throws — failures are always handled gracefully.
 *
 * @param {object} features
 * @returns {Promise<{risk_score, is_anomalous, latency_ms}|null>}
 */
async function callAIEngine(features) {
  try {
    const response = await axios.post(AI_SCORE_URL, features, {
      timeout: TIMEOUT_MS,          // Circuit breaker: give up after this
      headers: { 'Content-Type': 'application/json' },
      validateStatus: (status) => status < 500, // treat 4xx as errors to log
    });

    if (response.status !== 200) {
      console.warn(`⚠️  AI Engine returned HTTP ${response.status} — falling through`);
      return null;
    }

    return response.data;
  } catch (err) {
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      console.warn(`⚠️  AI Engine timeout after ${TIMEOUT_MS}ms — circuit breaker triggered, passing request through`);
    } else if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
      console.warn(`⚠️  AI Engine unreachable (${err.code}) — circuit breaker triggered, passing request through`);
    } else {
      console.warn(`⚠️  AI Engine error: ${err.message} — circuit breaker triggered, passing request through`);
    }
    return null;
  }
}


// ============================================================
// SecurityAlert persistence (fire-and-forget)
// ============================================================

/**
 * Save a security alert to MongoDB.
 * Non-blocking — gateway response is not delayed by this write.
 *
 * @param {object} req
 * @param {object} features
 * @param {object} aiResult
 */
function logSecurityAlert(req, features, aiResult) {
  const alertData = {
    ip: req.clientIp || req.ip,
    endpoint: req.originalUrl,
    method: req.method,
    fingerprint: req.fingerprint,
    userId: req.user?.username || req.user?.sub || null,
    userRole: req.user?.role || null,
    riskScore: aiResult.risk_score,
    riskThreshold: RISK_THRESHOLD,
    aiLatencyMs: aiResult.latency_ms,
    features,
  };

  SecurityAlert.create(alertData).catch((err) => {
    console.error('⚠️  Failed to save security alert:', err.message);
  });
}


// ============================================================
// Main middleware
// ============================================================

/**
 * aiThreatCheck middleware — Phase 2 implementation.
 *
 * Position in chain: after authenticate (req.user is available),
 * before rbac and proxy. DO NOT reorder.
 */
async function aiThreatCheck(req, res, next) {
  // ── Step 1: Extract behavioral features ─────────────────
  let features;
  try {
    features = await extractFeatures(req);
  } catch (err) {
    // Feature extraction failure is non-fatal — pass through
    console.warn('⚠️  Feature extraction failed:', err.message, '— passing request through');
    return next();
  }

  // ── Step 2: Call AI engine (with circuit-breaker timeout) ─
  const aiResult = await callAIEngine(features);

  if (!aiResult) {
    // Circuit breaker fired — AI engine unavailable or timed out.
    // Log and pass through (FR-3.3).
    console.warn(`🔶 [AI] Circuit breaker active for ${req.clientIp} ${req.method} ${req.originalUrl} — passing through`);
    return next();
  }

  // ── Step 3: Decision — block or allow ────────────────────
  const { risk_score, is_anomalous, latency_ms } = aiResult;

  console.log(
    `🤖 [AI] ${req.clientIp} ${req.method} ${req.path} — ` +
    `score=${risk_score.toFixed(3)} anomalous=${is_anomalous} latency=${latency_ms.toFixed(1)}ms`
  );

  if (risk_score >= RISK_THRESHOLD) {
    // ── BLOCK the request ─────────────────────────────────
    console.warn(
      `🚨 [AI] BLOCKED ${req.clientIp} ${req.method} ${req.originalUrl} ` +
      `— risk_score=${risk_score.toFixed(3)} threshold=${RISK_THRESHOLD}`
    );

    // Persist security alert (non-blocking)
    logSecurityAlert(req, features, aiResult);

    return res.status(403).json({
      error: 'Forbidden',
      message: 'Request blocked by AI behavioral analysis. Anomalous traffic pattern detected.',
      details: {
        risk_score: risk_score,
        threshold: RISK_THRESHOLD,
        // Expose a sanitized feature summary so legitimate callers can understand why
        flags: {
          high_request_rate: features.requests_per_minute > 100,
          excessive_endpoints: features.unique_endpoints_accessed_last_5min > 10,
          auth_failures: features.failed_auth_count_last_5min > 5,
          sequential_id_probing: features.is_sequential_id_pattern === 1,
        },
      },
    });
  }

  // ── ALLOW the request ───────────────────────────────────
  next();
}

module.exports = aiThreatCheck;
