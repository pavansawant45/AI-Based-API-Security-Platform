/**
 * Lightweight API client for the Gateway /admin endpoints.
 * Reads base URL from VITE_GATEWAY_URL (default: http://localhost:3000).
 * Always authenticates with the administrator's x-api-key header.
 */

export const GATEWAY_URL = (
  import.meta.env.VITE_GATEWAY_URL || 'http://localhost:3000'
).replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, status, retryAfter = null, body = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

/**
 * Perform an authenticated request to the gateway /admin API.
 *
 * @param {string} path - Relative path (e.g., '/admin/stats/overview?range=24h')
 * @param {object} options
 * @param {string} options.apiKey - Admin API key for x-api-key header
 * @param {string} [options.method='GET']
 * @param {object} [options.body]
 * @param {AbortSignal} [options.signal]
 */
export async function apiRequest(path, { apiKey, method = 'GET', body, signal } = {}) {
  const headers = {
    Accept: 'application/json',
  };

  if (apiKey) {
    headers['x-api-key'] = apiKey;
  }

  const init = {
    method,
    headers,
    signal,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${GATEWAY_URL}${path}`, init);
  } catch (err) {
    if (err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      `Cannot reach gateway at ${GATEWAY_URL}. Check that the gateway is running and CORS allows this origin.`,
      0
    );
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const retryAfter =
      response.status === 429
        ? Number(data?.retryAfter || response.headers.get('Retry-After')) || null
        : null;
    const message =
      data?.message || data?.error || `Request failed with HTTP ${response.status}`;
    throw new ApiError(message, response.status, retryAfter, data);
  }

  return data;
}

/**
 * Build a query string from an object, skipping null/undefined/empty values.
 */
export function buildQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}
