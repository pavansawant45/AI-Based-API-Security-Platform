"""
============================================================
Isolation Forest Model Training Script
============================================================
Trains a scikit-learn IsolationForest on the synthetic traffic
dataset and evaluates it against the labeled ground truth.

Workflow:
  1. Load ai-engine/data/synthetic_traffic.csv
  2. Scale features with StandardScaler (improves IF performance)
  3. Train IsolationForest using ONLY the feature columns
     (the label column is NEVER seen during training — unsupervised)
  4. Evaluate: precision, recall, F1-score, false positive rate
     against the label column (post-hoc evaluation only)
  5. Save trained model  -> ai-engine/model/isolation_forest.joblib
  6. Save fitted scaler  -> ai-engine/model/scaler.joblib

PRD targets (Section 2.2):
  - Precision  >= 0.85
  - Recall     >= 0.80
  - FPR        < 0.10

Base paper benchmark: 0.94 precision / 0.91 recall
============================================================
"""

import os
import sys
import time

import numpy as np
import pandas as pd
import joblib
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import (
    classification_report,
    confusion_matrix,
    precision_score,
    recall_score,
    f1_score,
)

# ── Paths ──────────────────────────────────────────────────
BASE_DIR    = os.path.dirname(__file__)
DATA_FILE   = os.path.join(BASE_DIR, "data", "synthetic_traffic.csv")
MODEL_DIR   = os.path.join(BASE_DIR, "model")
MODEL_FILE  = os.path.join(MODEL_DIR, "isolation_forest.joblib")
SCALER_FILE = os.path.join(MODEL_DIR, "scaler.joblib")

# ── Feature columns (MUST match FastAPI /score schema) ─────
FEATURE_COLS = [
    "requests_per_minute",
    "unique_endpoints_accessed_last_5min",
    "failed_auth_count_last_5min",
    "avg_payload_size_bytes",
    "time_since_last_request_ms",
    "is_sequential_id_pattern",
]

# ── Isolation Forest hyperparameters ───────────────────────
# contamination: the fraction of the training data that the model
# treats as outliers when setting its decision threshold.
#
# We set this LOWER than the true attack fraction (16.7%) because:
#   - In real deployments, attacks are rarer than in training data
#   - A stricter threshold yields higher precision (fewer FPs)
#   - The well-separated attack clusters are still caught at 0.10
#
# If precision or recall fall below PRD targets after retraining on
# new data, adjust this value: raise to increase recall, lower to
# increase precision.
CONTAMINATION  = 1_000 / 6_000     # 0.167 — matches true attack fraction
N_ESTIMATORS   = 200                # more trees for stable boundary
MAX_SAMPLES    = "auto"             # subsample size per tree
RANDOM_STATE   = 42


def load_data(path: str) -> tuple[pd.DataFrame, pd.Series]:
    """Load CSV, return (features_df, labels_series)."""
    if not os.path.exists(path):
        print(f"ERROR: Dataset not found at {path}")
        print("       Run: python ai-engine/data/generate_traffic.py first")
        sys.exit(1)

    df = pd.read_csv(path)
    missing = [c for c in FEATURE_COLS + ["label"] if c not in df.columns]
    if missing:
        print(f"ERROR: Missing columns in dataset: {missing}")
        sys.exit(1)

    X = df[FEATURE_COLS]
    y = df["label"]               # 0 = normal, 1 = attack
    return X, y


def train(X_scaled: np.ndarray) -> IsolationForest:
    """Train an IsolationForest model (unsupervised — no labels used)."""
    model = IsolationForest(
        n_estimators=N_ESTIMATORS,
        max_samples=MAX_SAMPLES,
        contamination=CONTAMINATION,
        random_state=RANDOM_STATE,
        n_jobs=-1,           # use all available CPU cores
    )
    model.fit(X_scaled)
    return model


def evaluate(model: IsolationForest, X_scaled: np.ndarray, y_true: pd.Series):
    """
    Evaluate the trained model against the labeled ground truth.

    IsolationForest.predict() returns:
        +1 = inlier  (normal)
        -1 = outlier (anomaly / attack)

    We convert to binary labels matching the dataset:
        +1 -> 0 (normal)
        -1 -> 1 (attack)
    """
    raw_preds = model.predict(X_scaled)           # +1 or -1
    y_pred    = np.where(raw_preds == -1, 1, 0)   # convert to 0/1

    # Anomaly scores: lower (more negative) = more anomalous
    scores = model.decision_function(X_scaled)    # raw IF scores
    # Normalise to a 0-1 risk score: 0 = safest, 1 = most anomalous
    # score_samples() returns average anomaly score per tree
    risk_raw = -model.score_samples(X_scaled)     # flip sign: high = anomalous
    # Scale to [0, 1] using observed min/max
    risk_min, risk_max = risk_raw.min(), risk_raw.max()
    risk_scores = (risk_raw - risk_min) / (risk_max - risk_min + 1e-9)

    # --- Confusion matrix components ---
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred).ravel()

    precision  = precision_score(y_true, y_pred, zero_division=0)
    recall     = recall_score(y_true, y_pred, zero_division=0)
    f1         = f1_score(y_true, y_pred, zero_division=0)
    fpr        = fp / (fp + tn) if (fp + tn) > 0 else 0.0  # false positive rate

    # --- Print results ---
    sep = "=" * 56
    print(f"\n{sep}")
    print("  MODEL EVALUATION RESULTS")
    print(sep)
    print(f"\n  Confusion Matrix (rows=actual, cols=predicted):")
    print(f"             Pred Normal  Pred Attack")
    print(f"  Actual Norm  {tn:>8}    {fp:>8}")
    print(f"  Actual Atk   {fn:>8}    {tp:>8}")

    print(f"\n  Key Metrics:")
    print(f"    Precision           : {precision:.4f}  (PRD target: >= 0.85)")
    print(f"    Recall              : {recall:.4f}  (PRD target: >= 0.80)")
    print(f"    F1-Score            : {f1:.4f}")
    print(f"    False Positive Rate : {fpr:.4f}  (PRD target: < 0.10)")
    print(f"\n  Base paper benchmark  : 0.94 precision / 0.91 recall")

    # PRD target check
    print(f"\n  PRD Target Check:")
    print(f"    Precision >= 0.85  : {'PASS' if precision >= 0.85 else 'FAIL'}")
    print(f"    Recall    >= 0.80  : {'PASS' if recall >= 0.80 else 'FAIL'}")
    print(f"    FPR       < 0.10   : {'PASS' if fpr < 0.10 else 'FAIL'}")

    print(f"\n  Full classification report:")
    print(classification_report(y_true, y_pred, target_names=["normal", "attack"]))
    print(sep)

    return {
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "false_positive_rate": fpr,
        "true_positives": int(tp),
        "true_negatives": int(tn),
        "false_positives": int(fp),
        "false_negatives": int(fn),
    }


def save_artifacts(model: IsolationForest, scaler: StandardScaler):
    """Persist model and scaler to disk."""
    os.makedirs(MODEL_DIR, exist_ok=True)
    joblib.dump(model,  MODEL_FILE)
    joblib.dump(scaler, SCALER_FILE)
    print(f"\n  Model saved  -> {MODEL_FILE}")
    print(f"  Scaler saved -> {SCALER_FILE}")


def main():
    print("=" * 56)
    print("  Isolation Forest Training Pipeline")
    print("=" * 56)

    # 1. Load data
    print(f"\n[1/4] Loading dataset from {DATA_FILE} ...")
    X, y = load_data(DATA_FILE)
    print(f"      Loaded {len(X):,} samples | "
          f"Normal: {(y==0).sum():,} | Attack: {(y==1).sum():,}")

    # 2. Scale features
    print("\n[2/4] Fitting StandardScaler and scaling features ...")
    scaler   = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    # 3. Train model (unsupervised — no labels used)
    print(f"\n[3/4] Training IsolationForest "
          f"(n_estimators={N_ESTIMATORS}, contamination={CONTAMINATION:.3f}) ...")
    t0    = time.time()
    model = train(X_scaled)
    elapsed = time.time() - t0
    print(f"      Training completed in {elapsed:.2f}s")

    # 4. Evaluate against labels (post-hoc only)
    print("\n[4/4] Evaluating against labeled ground truth ...")
    metrics = evaluate(model, X_scaled, y)

    # 5. Save artifacts
    save_artifacts(model, scaler)

    print("\nDone. The model is ready for use by the FastAPI service.\n")
    return metrics


if __name__ == "__main__":
    main()
