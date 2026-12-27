/**
 * ============================================================
 * SecurityAlert Model
 * ============================================================
 * Mongoose schema for the "security_alerts" collection.
 * A security alert is created whenever the AI engine flags a
 * request as anomalous and the gateway blocks it (Phase 2).
 *
 * Implements FR-4.1: Automatically block requests exceeding
 *   the defined risk threshold.
 * Implements FR-3.1: Real-time anomaly risk score per request.
 *
 * The dashboard (Phase 3) will query this collection for the
 * "Alerts & Incidents" page (FR-5.3).
 * ============================================================
 */

const mongoose = require('mongoose');

const securityAlertSchema = new mongoose.Schema(
  {
    // ── Request context ──────────────────────────────────
    ip: {
      type: String,
      required: true,
      index: true,
    },

    endpoint: {
      type: String,
      required: true,
    },

    method: {
      type: String,
      required: true,
    },

    fingerprint: {
      type: String,
      index: true,
    },

    // Authenticated user at the time of the request (if known)
    userId: {
      type: String,
    },

    userRole: {
      type: String,
    },

    // ── AI Engine output ─────────────────────────────────
    // Normalized risk score [0, 1]; higher = more anomalous
    riskScore: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
    },

    // The configured threshold that was exceeded
    riskThreshold: {
      type: Number,
      required: true,
    },

    // Time (ms) the AI engine took to produce this score
    aiLatencyMs: {
      type: Number,
    },

    // ── Behavioral features sent to the AI engine ────────
    // Stored for explainability and dashboard display
    features: {
      requests_per_minute:                   { type: Number },
      unique_endpoints_accessed_last_5min:   { type: Number },
      failed_auth_count_last_5min:           { type: Number },
      avg_payload_size_bytes:                { type: Number },
      time_since_last_request_ms:            { type: Number },
      is_sequential_id_pattern:             { type: Number },
    },

    // ── Alert metadata ───────────────────────────────────
    // When the threat was detected
    detectedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },

    // Severity derived from risk score:
    //   critical >= 0.9, high >= 0.75, medium >= 0.6
    severity: {
      type: String,
      enum: ['medium', 'high', 'critical'],
      default: 'medium',
    },

    // Resolution status (for Phase 3 dashboard Alerts page)
    resolved: {
      type: Boolean,
      default: false,
    },
  },
  {
    collection: 'security_alerts',
    timestamps: true,
  }
);

/**
 * Derive severity from risk score before saving.
 */
securityAlertSchema.pre('save', function (next) {
  if (this.riskScore >= 0.9) {
    this.severity = 'critical';
  } else if (this.riskScore >= 0.75) {
    this.severity = 'high';
  } else {
    this.severity = 'medium';
  }
  next();
});

// Index createdAt for efficient alert filtering and overview aggregations
securityAlertSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SecurityAlert', securityAlertSchema);
