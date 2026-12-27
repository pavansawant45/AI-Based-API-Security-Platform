/**
 * ============================================================
 * Admin API Routes (Phase 3 — Step A)
 * ============================================================
 * Backend API for the security monitoring dashboard.
 * Mounted at /admin in index.js behind:
 *   adminCors -> adminRateLimiter -> authenticate -> rbac(['admin'])
 *
 * IMPORTANT: /admin requests intentionally bypass requestLogger
 * and aiThreatCheck so dashboard polling does not pollute the
 * behavioral feature baselines for the admin's IP.
 *
 * Endpoints:
 *   GET    /admin/stats/overview?range=24h
 *   GET    /admin/stats/timeseries?range=24h&bucket=5m
 *   GET    /admin/traffic
 *   GET    /admin/alerts
 *   GET    /admin/alerts/:id
 *   GET    /admin/blacklist
 *   POST   /admin/blacklist
 *   DELETE /admin/blacklist/:identifier   (ObjectId or IP)
 *   GET    /admin/whitelist
 *   POST   /admin/whitelist
 *   DELETE /admin/whitelist/:identifier   (ObjectId or IP)
 *   GET    /admin/system
 * ============================================================
 */

const express = require('express');
const net = require('net');
const mongoose = require('mongoose');
const RequestLog = require('../models/RequestLog');
const SecurityAlert = require('../models/SecurityAlert');
const BlacklistEntry = require('../models/BlacklistEntry');
const WhitelistEntry = require('../models/WhitelistEntry');
const {
  getOverviewStats,
  getTimeseriesStats,
  getSystemStatus,
} = require('../services/statsService');

const router = express.Router();

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;

// ── Shared helpers ──────────────────────────────────────────

/**
 * Parse and bound pagination query params (limit capped at 200).
 */
function parsePagination(query) {
  const pageRaw = parseInt(query.page, 10);
  const limitRaw = parseInt(query.limit, 10);

  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1
    ? Math.min(limitRaw, MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  return { page, limit, skip: (page - 1) * limit };
}

/**
 * Parse an ISO date string or numeric timestamp query param.
 * Returns { date, error }.
 */
function parseDateParam(value, paramName) {
  if (value === undefined || value === '') {
    return { date: null, error: null };
  }
  const asNumber = Number(value);
  const date = Number.isFinite(asNumber) && /^\d+$/.test(String(value).trim())
    ? new Date(asNumber)
    : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return { date: null, error: `Invalid "${paramName}" date parameter.` };
  }
  return { date, error: null };
}

/**
 * Escape special regex characters so user input cannot trigger ReDoS.
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validate and normalize payload for POST /blacklist and POST /whitelist.
 */
function parseIpEntryBody(body, defaultReason) {
  const ip = typeof body?.ip === 'string' ? body.ip.trim() : '';
  if (!ip || net.isIP(ip) === 0) {
    return { error: 'A valid IPv4 or IPv6 "ip" field is required.' };
  }

  const reason =
    typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim()
      : defaultReason;

  let expiresAt = null;
  if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
    const parsed = new Date(body.expiresAt);
    if (Number.isNaN(parsed.getTime())) {
      return { error: 'Invalid "expiresAt" timestamp. Provide an ISO 8601 date string.' };
    }
    if (parsed.getTime() <= Date.now()) {
      return { error: '"expiresAt" must be a future timestamp.' };
    }
    expiresAt = parsed;
  }

  return { ip, reason, expiresAt, error: null };
}

/**
 * Handle async route errors cleanly with statusCode support.
 */
function handleError(res, err, label) {
  if (err.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({
      error: 'Bad Request',
      message: err.message,
    });
  }
  console.error(`❌ [Admin] ${label}:`, err.message);
  return res.status(500).json({
    error: 'Internal Server Error',
    message: `Failed to ${label}.`,
  });
}

// ============================================================
// 1. STATS — Overview & Timeseries
// ============================================================

/**
 * GET /admin/stats/overview?range=24h
 */
router.get('/stats/overview', async (req, res) => {
  try {
    const range = req.query.range || '24h';
    const overview = await getOverviewStats(range);
    res.json(overview);
  } catch (err) {
    handleError(res, err, 'fetch overview stats');
  }
});

/**
 * GET /admin/stats/timeseries?range=24h&bucket=5m
 */
router.get('/stats/timeseries', async (req, res) => {
  try {
    const range = req.query.range || '24h';
    const bucket = req.query.bucket || '5m';
    const timeseries = await getTimeseriesStats(range, bucket);
    res.json(timeseries);
  } catch (err) {
    handleError(res, err, 'fetch timeseries stats');
  }
});

// ============================================================
// 2. TRAFFIC — Paginated request_logs
// ============================================================

/**
 * GET /admin/traffic?ip=&endpoint=&status=&from=&to=&page=1&limit=50
 * Raw request headers are omitted from the list projection to keep
 * responses lightweight and avoid exposing bearer tokens / API keys.
 */
router.get('/traffic', async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};

    if (req.query.ip) {
      filter.ip = String(req.query.ip).trim();
    }

    if (req.query.endpoint) {
      const endpointQuery = String(req.query.endpoint).trim();
      filter.endpoint = { $regex: escapeRegex(endpointQuery), $options: 'i' };
    }

    if (req.query.status !== undefined && req.query.status !== '') {
      const statusCode = parseInt(req.query.status, 10);
      if (!Number.isFinite(statusCode) || statusCode < 100 || statusCode > 599) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'Invalid "status" parameter. Provide an HTTP status code (100-599).',
        });
      }
      filter.statusCode = statusCode;
    }

    const fromResult = parseDateParam(req.query.from, 'from');
    if (fromResult.error) {
      return res.status(400).json({ error: 'Bad Request', message: fromResult.error });
    }
    const toResult = parseDateParam(req.query.to, 'to');
    if (toResult.error) {
      return res.status(400).json({ error: 'Bad Request', message: toResult.error });
    }

    if (fromResult.date || toResult.date) {
      filter.timestamp = {};
      if (fromResult.date) filter.timestamp.$gte = fromResult.date;
      if (toResult.date) filter.timestamp.$lte = toResult.date;
    }

    const projection = {
      ip: 1,
      endpoint: 1,
      endpointNormalized: 1,
      method: 1,
      statusCode: 1,
      responseTimeMs: 1,
      timestamp: 1,
      fingerprint: 1,
      userId: 1,
      userRole: 1,
    };

    const [data, total] = await Promise.all([
      RequestLog.find(filter, projection)
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      RequestLog.countDocuments(filter),
    ]);

    res.json({
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    handleError(res, err, 'fetch traffic logs');
  }
});

// ============================================================
// 3. ALERTS — Paginated security_alerts + detail view
// ============================================================

/**
 * GET /admin/alerts?minScore=&ip=&from=&to=&page=1&limit=50
 */
router.get('/alerts', async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};

    if (req.query.minScore !== undefined && req.query.minScore !== '') {
      const minScore = parseFloat(req.query.minScore);
      if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'Invalid "minScore" parameter. Provide a number between 0 and 1.',
        });
      }
      filter.riskScore = { $gte: minScore };
    }

    if (req.query.ip) {
      filter.ip = String(req.query.ip).trim();
    }

    const fromResult = parseDateParam(req.query.from, 'from');
    if (fromResult.error) {
      return res.status(400).json({ error: 'Bad Request', message: fromResult.error });
    }
    const toResult = parseDateParam(req.query.to, 'to');
    if (toResult.error) {
      return res.status(400).json({ error: 'Bad Request', message: toResult.error });
    }

    if (fromResult.date || toResult.date) {
      filter.createdAt = {};
      if (fromResult.date) filter.createdAt.$gte = fromResult.date;
      if (toResult.date) filter.createdAt.$lte = toResult.date;
    }

    const [data, total] = await Promise.all([
      SecurityAlert.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SecurityAlert.countDocuments(filter),
    ]);

    res.json({
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    handleError(res, err, 'fetch security alerts');
  }
});

/**
 * GET /admin/alerts/:id
 */
router.get('/alerts/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid alert ID format.',
      });
    }

    const alert = await SecurityAlert.findById(id).lean();
    if (!alert) {
      return res.status(404).json({
        error: 'Not Found',
        message: `Security alert ${id} not found.`,
      });
    }

    res.json(alert);
  } catch (err) {
    handleError(res, err, 'fetch security alert detail');
  }
});

// ============================================================
// 4. BLACKLIST — List, Add, Remove
// ============================================================

/**
 * GET /admin/blacklist
 */
router.get('/blacklist', async (req, res) => {
  try {
    const now = new Date();
    const entries = await BlacklistEntry.find().sort({ createdAt: -1 }).lean();
    const data = entries.map((entry) => ({
      ...entry,
      active: !entry.expiresAt || new Date(entry.expiresAt) > now,
    }));

    res.json({ data, total: data.length });
  } catch (err) {
    handleError(res, err, 'list blacklist entries');
  }
});

/**
 * POST /admin/blacklist
 * Body: { ip, reason?, expiresAt? }
 */
router.post('/blacklist', async (req, res) => {
  try {
    const parsed = parseIpEntryBody(req.body, 'Manually blacklisted');
    if (parsed.error) {
      return res.status(400).json({ error: 'Bad Request', message: parsed.error });
    }

    const existing = await BlacklistEntry.findOne({ ip: parsed.ip });
    const entry = await BlacklistEntry.findOneAndUpdate(
      { ip: parsed.ip },
      { ip: parsed.ip, reason: parsed.reason, expiresAt: parsed.expiresAt },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(existing ? 200 : 201).json(entry);
  } catch (err) {
    handleError(res, err, 'add blacklist entry');
  }
});

/**
 * DELETE /admin/blacklist/:identifier
 * Accepts either a MongoDB ObjectId or an IP address.
 */
router.delete('/blacklist/:identifier', async (req, res) => {
  try {
    const { identifier } = req.params;
    const filter = mongoose.Types.ObjectId.isValid(identifier)
      ? { _id: identifier }
      : { ip: identifier };

    const deleted = await BlacklistEntry.findOneAndDelete(filter).lean();
    if (!deleted) {
      return res.status(404).json({
        error: 'Not Found',
        message: `Blacklist entry "${identifier}" not found.`,
      });
    }

    res.json({ message: 'Blacklist entry removed.', deleted });
  } catch (err) {
    handleError(res, err, 'remove blacklist entry');
  }
});

// ============================================================
// 5. WHITELIST — List, Add, Remove
// ============================================================

/**
 * GET /admin/whitelist
 */
router.get('/whitelist', async (req, res) => {
  try {
    const now = new Date();
    const entries = await WhitelistEntry.find().sort({ createdAt: -1 }).lean();
    const data = entries.map((entry) => ({
      ...entry,
      active: !entry.expiresAt || new Date(entry.expiresAt) > now,
    }));

    res.json({ data, total: data.length });
  } catch (err) {
    handleError(res, err, 'list whitelist entries');
  }
});

/**
 * POST /admin/whitelist
 * Body: { ip, reason?, expiresAt? }
 */
router.post('/whitelist', async (req, res) => {
  try {
    const parsed = parseIpEntryBody(req.body, 'Manually whitelisted');
    if (parsed.error) {
      return res.status(400).json({ error: 'Bad Request', message: parsed.error });
    }

    const existing = await WhitelistEntry.findOne({ ip: parsed.ip });
    const entry = await WhitelistEntry.findOneAndUpdate(
      { ip: parsed.ip },
      { ip: parsed.ip, reason: parsed.reason, expiresAt: parsed.expiresAt },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(existing ? 200 : 201).json(entry);
  } catch (err) {
    handleError(res, err, 'add whitelist entry');
  }
});

/**
 * DELETE /admin/whitelist/:identifier
 * Accepts either a MongoDB ObjectId or an IP address.
 */
router.delete('/whitelist/:identifier', async (req, res) => {
  try {
    const { identifier } = req.params;
    const filter = mongoose.Types.ObjectId.isValid(identifier)
      ? { _id: identifier }
      : { ip: identifier };

    const deleted = await WhitelistEntry.findOneAndDelete(filter).lean();
    if (!deleted) {
      return res.status(404).json({
        error: 'Not Found',
        message: `Whitelist entry "${identifier}" not found.`,
      });
    }

    res.json({ message: 'Whitelist entry removed.', deleted });
  } catch (err) {
    handleError(res, err, 'remove whitelist entry');
  }
});

// ============================================================
// 6. SYSTEM — Gateway uptime, dependency health, config
// ============================================================

/**
 * GET /admin/system
 */
router.get('/system', async (req, res) => {
  try {
    const status = await getSystemStatus();
    res.json(status);
  } catch (err) {
    handleError(res, err, 'fetch system status');
  }
});

module.exports = router;
