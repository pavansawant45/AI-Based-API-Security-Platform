/**
 * ============================================================
 * Admin API Rate Limiter Middleware
 * ============================================================
 * Dedicated higher-limit Redis sliding-window rate limiter for
 * /admin routes (dashboard polling, admin operations).
 *
 * Uses a SEPARATE Redis key prefix ("admin_ratelimit:") so
 * dashboard polling NEVER inflates the /api rate-limit counter
 * or the AI engine's requests_per_minute behavioral feature.
 *
 * Configuration (via .env -> config/index.js):
 *   ADMIN_RATE_LIMIT_MAX            (default: 600)
 *   ADMIN_RATE_LIMIT_WINDOW_SECONDS (default: 60)
 * ============================================================
 */

const redisClient = require('../config/redis');
const config = require('../config/index');
const { getClientIp } = require('./requestLogger');

async function adminRateLimiter(req, res, next) {
  const clientIp = req.clientIp || getClientIp(req);
  req.clientIp = clientIp;

  const { max, windowSeconds } = config.adminRateLimit;
  const currentWindow = Math.floor(Date.now() / 1000 / windowSeconds);
  const redisKey = `admin_ratelimit:${clientIp}:${currentWindow}`;

  try {
    const requestCount = await redisClient.incr(redisKey);

    if (requestCount === 1) {
      await redisClient.expire(redisKey, windowSeconds);
    }

    const remaining = Math.max(0, max - requestCount);
    const resetTime = (currentWindow + 1) * windowSeconds;

    res.set({
      'X-RateLimit-Limit': max,
      'X-RateLimit-Remaining': remaining,
      'X-RateLimit-Reset': resetTime,
    });

    if (requestCount > max) {
      return res.status(429).json({
        error: 'Too Many Requests',
        message: `Admin rate limit exceeded. Maximum ${max} requests per ${windowSeconds} seconds.`,
        retryAfter: windowSeconds,
      });
    }

    next();
  } catch (err) {
    // Fail open if Redis is temporarily unavailable
    console.error('⚠️  Admin rate limiter error (failing open):', err.message);
    next();
  }
}

module.exports = adminRateLimiter;
