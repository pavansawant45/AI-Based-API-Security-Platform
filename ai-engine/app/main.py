"""
============================================================
FastAPI AI Engine — POST /score + GET /health
============================================================
Lightweight scoring service that wraps the trained
IsolationForest model. Loaded at startup; zero per-request
model I/O overhead.

Endpoints:
  POST /score   — Accept 6 behavioral features, return risk score
  GET  /health  — Service + model load status

Design constraints (from PRD Section 5.3, NFR-1):
  - Respond in < 150 ms total budget (gateway has 500 ms timeout)
  - No heavy dependencies (no TF/PyTorch)
  - Fail gracefully if model files are missing
============================================================
"""

from __future__ import annotations

import os
import time
from typing import Optional

import joblib
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

# ── Paths (relative to /app inside Docker) ─────────────────
MODEL_FILE  = os.environ.get("MODEL_FILE",  "/app/model/isolation_forest.joblib")
SCALER_FILE = os.environ.get("SCALER_FILE", "/app/model/scaler.joblib")

# ── Feature column order — MUST match train_model.py ───────
FEATURE_COLS = [
    "requests_per_minute",
    "unique_endpoints_accessed_last_5min",
    "failed_auth_count_last_5min",
    "avg_payload_size_bytes",
    "time_since_last_request_ms",
    "is_sequential_id_pattern",
]

# ── FastAPI app ─────────────────────────────────────────────
app = FastAPI(
    title="AI Threat Detection Engine",
    description="Isolation Forest-based anomaly scoring for API requests",
    version="2.0.0",
)

# ── Global model state (loaded once at startup) ─────────────
_model  = None
_scaler = None
_model_load_error: Optional[str] = None
_risk_score_min: float = 0.0
_risk_score_max: float = 1.0


# ============================================================
# Pydantic schemas
# ============================================================

class ScoreRequest(BaseModel):
    """6 behavioral features extracted from the request context."""
    requests_per_minute: float = Field(
        ..., ge=0, description="Requests per minute from this IP in the last window"
    )
    unique_endpoints_accessed_last_5min: int = Field(
        ..., ge=0, description="Number of distinct endpoints accessed in the last 5 min"
    )
    failed_auth_count_last_5min: int = Field(
        ..., ge=0, description="Number of failed authentication attempts in the last 5 min"
    )
    avg_payload_size_bytes: float = Field(
        ..., ge=0, description="Average request body size in bytes"
    )
    time_since_last_request_ms: float = Field(
        ..., ge=0, description="Milliseconds since this IP's previous request"
    )
    is_sequential_id_pattern: int = Field(
        ..., ge=0, le=1, description="1 if sequential/incremental resource IDs detected, else 0"
    )


class ScoreResponse(BaseModel):
    """Anomaly scoring result."""
    risk_score: float = Field(description="Normalized anomaly score in [0, 1]; higher = more anomalous")
    is_anomalous: bool = Field(description="True if the request is classified as anomalous")
    latency_ms: float = Field(description="Time taken by this scoring call in milliseconds")


class HealthResponse(BaseModel):
    """Service health status."""
    status: str
    model_loaded: bool
    model_file: str
    scaler_file: str
    error: Optional[str] = None


# ============================================================
# Startup — load model and scaler once
# ============================================================

@app.on_event("startup")
async def load_model():
    """
    Load the Isolation Forest model and scaler at startup.
    If loading fails, the service stays up but /score will return 503.
    """
    global _model, _scaler, _model_load_error

    try:
        if not os.path.exists(MODEL_FILE):
            raise FileNotFoundError(f"Model file not found: {MODEL_FILE}")
        if not os.path.exists(SCALER_FILE):
            raise FileNotFoundError(f"Scaler file not found: {SCALER_FILE}")

        _model  = joblib.load(MODEL_FILE)
        _scaler = joblib.load(SCALER_FILE)
        _model_load_error = None
        print(f"[AI Engine] Model loaded from  : {MODEL_FILE}")
        print(f"[AI Engine] Scaler loaded from : {SCALER_FILE}")
        print("[AI Engine] Ready to score requests.")

    except Exception as exc:
        _model_load_error = str(exc)
        print(f"[AI Engine] WARNING: Failed to load model — {exc}")
        print("[AI Engine] /score will return 503 until model is available.")


# ============================================================
# Helpers
# ============================================================

def _compute_risk_score(features: list[float]) -> tuple[float, bool]:
    """
    Run the Isolation Forest pipeline and return (risk_score, is_anomalous).

    IsolationForest.predict() returns +1 (inlier) or -1 (outlier).
    score_samples() returns the average anomaly score (lower = more anomalous).
    We flip and normalize to a [0, 1] risk score.
    """
    X = np.array([features])
    X_scaled = _scaler.transform(X)

    # Decision: +1 = normal, -1 = anomalous
    raw_pred = _model.predict(X_scaled)[0]
    is_anomalous = (raw_pred == -1)

    # Raw anomaly score (lower = more anomalous in IF convention)
    raw_score = _model.score_samples(X_scaled)[0]

    # Flip sign: higher raw_risk = more anomalous
    raw_risk = -raw_score

    # Normalize using the contamination-aware offset.
    # IF's decision boundary sits at 0 in score_samples space.
    # We map: score_samples = 0 -> risk = 0.5 (decision boundary)
    # Empirically: typical inlier range -0.1 to -0.6, outlier beyond -0.6
    # Simple linear map: risk = clip((raw_risk + 0.1) / 0.8, 0, 1)
    # This gives ~0.0-0.25 for clear inliers and ~0.75-1.0 for clear outliers.
    risk_score = float(np.clip((raw_risk + 0.1) / 0.8, 0.0, 1.0))

    return risk_score, bool(is_anomalous)


# ============================================================
# Routes
# ============================================================

@app.post("/score", response_model=ScoreResponse)
async def score(request: ScoreRequest) -> ScoreResponse:
    """
    Score an incoming API request for anomalous behavior.

    Returns a risk score in [0, 1] and an is_anomalous flag.
    The threshold is determined by the IsolationForest contamination
    parameter set at training time (~0.167).

    Called synchronously by the gateway on every request — must
    complete well within the 500 ms gateway timeout.
    """
    if _model is None or _scaler is None:
        raise HTTPException(
            status_code=503,
            detail=f"Model not loaded: {_model_load_error}. "
                   "Run train_model.py and restart the service.",
        )

    t_start = time.perf_counter()

    features = [
        request.requests_per_minute,
        request.unique_endpoints_accessed_last_5min,
        request.failed_auth_count_last_5min,
        request.avg_payload_size_bytes,
        request.time_since_last_request_ms,
        request.is_sequential_id_pattern,
    ]

    risk_score, is_anomalous = _compute_risk_score(features)
    latency_ms = (time.perf_counter() - t_start) * 1000

    return ScoreResponse(
        risk_score=round(risk_score, 4),
        is_anomalous=is_anomalous,
        latency_ms=round(latency_ms, 3),
    )


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    """
    Health check endpoint.
    Reports whether the model and scaler are loaded and ready.
    Always returns 200 — the gateway circuit breaker handles 503s.
    """
    model_loaded = (_model is not None and _scaler is not None)
    return HealthResponse(
        status="healthy" if model_loaded else "degraded",
        model_loaded=model_loaded,
        model_file=MODEL_FILE,
        scaler_file=SCALER_FILE,
        error=_model_load_error,
    )
