/**
 * ============================================================
 * Endpoint Normalization Utility
 * ============================================================
 * Strips query strings / fragments and replaces numeric or
 * UUID path segments with ":id" so dynamic resource routes
 * collapse to a canonical pattern.
 *
 * Examples:
 *   "/api/users/42?fields=name"                          -> "/api/users/:id"
 *   "/api/orders/550e8400-e29b-41d4-a716-446655440000"   -> "/api/orders/:id"
 *   "/api/users/42/orders/99"                            -> "/api/users/:id/orders/:id"
 *   "/api/v1/users"                                      -> "/api/v1/users"
 *
 * NOTE: The current Isolation Forest model was trained on RAW
 * endpoints, so this normalized value is stored alongside the
 * raw endpoint and only fed to the AI feature extractor when
 * NORMALIZE_ENDPOINTS=true (which requires retraining first).
 * ============================================================
 */

const NUMERIC_SEGMENT_REGEX = /^\d+$/;
const UUID_SEGMENT_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalize a request URL/path by removing its query string
 * and replacing numeric or UUID path segments with ":id".
 *
 * @param {string} url - Raw URL or path (e.g., req.originalUrl)
 * @returns {string}   - Normalized endpoint path
 */
function normalizeEndpoint(url) {
  if (!url || typeof url !== 'string') {
    return '/';
  }

  // Strip query string and any hash fragment
  const pathOnly = url.split('?')[0].split('#')[0];
  if (!pathOnly) {
    return '/';
  }

  const normalized = pathOnly
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      if (NUMERIC_SEGMENT_REGEX.test(segment) || UUID_SEGMENT_REGEX.test(segment)) {
        return ':id';
      }
      return segment;
    })
    .join('/');

  return normalized || '/';
}

module.exports = { normalizeEndpoint };
