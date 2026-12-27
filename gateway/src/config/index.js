/**
 * ============================================================
 * Centralized Configuration Module
 * ============================================================
 * All application configuration is sourced from environment
 * variables. This module provides a single import point for
 * config values, with sensible defaults for development.
 *
 * IMPORTANT: Never hardcode secrets or service URLs in code.
 * All values must come from the .env file.
 * ============================================================
 */

require('dotenv').config();

const config = {
  // --- Server ---
  port: parseInt(process.env.GATEWAY_PORT, 10) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',

  // --- JWT ---
  jwt: {
    secret: process.env.JWT_SECRET || 'default-dev-secret',
    expiration: process.env.JWT_EXPIRATION || '1h',
  },

  // --- MongoDB ---
  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/api_security_platform',
    dbName: process.env.MONGO_DB_NAME || 'api_security_platform',
  },

  // --- Redis ---
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
  },

  // --- Rate Limiting (for /api traffic) ---
  rateLimit: {
    max: parseInt(process.env.RATE_LIMIT_MAX, 10) || 100,       // Max requests per window
    windowSeconds: parseInt(process.env.RATE_LIMIT_WINDOW_SECONDS, 10) || 60, // Window size in seconds
  },

  // --- Admin API Rate Limiting (higher limit for dashboard polling) ---
  adminRateLimit: {
    max: parseInt(process.env.ADMIN_RATE_LIMIT_MAX, 10) || 600,
    windowSeconds: parseInt(process.env.ADMIN_RATE_LIMIT_WINDOW_SECONDS, 10) || 60,
  },

  // --- Phase 3: Dashboard CORS & Log Retention ---
  // Origin(s) allowed to call /admin from a browser (comma-separated for multiple)
  dashboardOrigin: process.env.DASHBOARD_ORIGIN || 'http://localhost:5173',

  // TTL retention for request_logs in days (keeps MongoDB bounded on small hosts)
  logRetentionDays: (() => {
    const parsed = parseInt(process.env.LOG_RETENTION_DAYS, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
  })(),

  // --- Endpoint Normalization Switch ---
  // When false (default), AI unique-endpoints feature uses raw endpoint strings
  // (matching the data the current Isolation Forest model was trained on).
  // When true, it uses endpointNormalized — REQUIRES retraining the model on
  // matching normalized data before enabling in production.
  normalizeEndpoints: process.env.NORMALIZE_ENDPOINTS === 'true',

  // --- Backend Service URLs (for proxy routing) ---
  services: {
    userService: process.env.USER_SERVICE_URL || 'http://localhost:4001',
    orderService: process.env.ORDER_SERVICE_URL || 'http://localhost:4002',
  },

  // --- Phase 2: AI Engine (Isolation Forest scoring service) ---
  aiEngine: {
    // Base URL of the FastAPI service
    url: process.env.AI_ENGINE_URL || 'http://localhost:8001',
    // Max ms to wait for a /score response before falling back (FR-3.3)
    timeoutMs: parseInt(process.env.AI_ENGINE_TIMEOUT_MS, 10) || 500,
    // Risk score [0-1] above which a request is classified as anomalous
    riskThreshold: parseFloat(process.env.AI_RISK_THRESHOLD) || 0.6,
  },
};

module.exports = config;
