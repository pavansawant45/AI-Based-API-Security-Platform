"""
============================================================
AI Threat Detection — Threshold Sweep Evaluation
============================================================
Evaluates the trained Isolation Forest model across risk score
thresholds (0.10 to 0.90 in steps of 0.05) to find the optimal
operational operating point for AI_RISK_THRESHOLD.

Reuses _compute_risk_score() directly from app.main to guarantee
exact parity with live FastAPI inference.
============================================================
"""

from __future__ import annotations

import os
import sys
import warnings
warnings.filterwarnings("ignore", category=UserWarning)

import numpy as np
import pandas as pd
import joblib
import matplotlib
matplotlib.use("Agg")  # Non-interactive backend for headless / script execution
import matplotlib.pyplot as plt

# ── Ensure ai-engine directory is on sys.path for app.main import ──
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

import app.main as ai_main
from app.main import _compute_risk_score, FEATURE_COLS

# ── File Paths ──────────────────────────────────────────────
MODEL_DIR   = os.path.join(CURRENT_DIR, "model")
MODEL_FILE  = os.path.join(MODEL_DIR, "isolation_forest.joblib")
SCALER_FILE = os.path.join(MODEL_DIR, "scaler.joblib")
DATA_FILE   = os.path.join(CURRENT_DIR, "data", "synthetic_traffic.csv")
PLOT_FILE   = os.path.join(MODEL_DIR, "precision_recall_curve.png")

CURRENT_THRESHOLD = 0.60


def load_artifacts():
    """Load model, scaler, and synthetic evaluation dataset."""
    if not os.path.exists(MODEL_FILE):
        raise FileNotFoundError(f"Model file not found: {MODEL_FILE}")
    if not os.path.exists(SCALER_FILE):
        raise FileNotFoundError(f"Scaler file not found: {SCALER_FILE}")
    if not os.path.exists(DATA_FILE):
        raise FileNotFoundError(f"Dataset not found: {DATA_FILE}")

    print(f"[*] Loading model from : {MODEL_FILE}")
    model = joblib.load(MODEL_FILE)
    print(f"[*] Loading scaler from: {SCALER_FILE}")
    scaler = joblib.load(SCALER_FILE)

    # Inject model and scaler into app.main module state
    ai_main._model = model
    ai_main._scaler = scaler

    print(f"[*] Loading dataset from: {DATA_FILE}")
    df = pd.read_csv(DATA_FILE)
    print(f"[*] Total dataset rows : {len(df)} (Attacks: {(df['label'] == 1).sum()}, Normal: {(df['label'] == 0).sum()})")

    return df


def compute_all_risk_scores(df: pd.DataFrame) -> np.ndarray:
    """
    Computes continuous risk_score for every sample using app.main._compute_risk_score.
    """
    print("[*] Computing continuous risk scores via app.main._compute_risk_score()...")
    scores = []
    # Extract feature matrix as list of float lists
    features_list = df[FEATURE_COLS].to_numpy(dtype=float)

    for i, row in enumerate(features_list):
        score, _ = _compute_risk_score(row.tolist())
        scores.append(score)

    scores_arr = np.array(scores, dtype=float)
    print(f"[*] Computed {len(scores_arr)} risk scores (min={scores_arr.min():.4f}, max={scores_arr.max():.4f}, mean={scores_arr.mean():.4f})")
    return scores_arr


def evaluate_threshold_sweep(y_true: np.ndarray, risk_scores: np.ndarray):
    """
    Sweeps thresholds from 0.1 to 0.9 in steps of 0.05 and collects metrics.
    """
    thresholds = np.round(np.arange(0.10, 0.90 + 1e-5, 0.05), 2)
    results = []

    for t in thresholds:
        y_pred = (risk_scores >= t).astype(int)

        tp = int(np.sum((y_true == 1) & (y_pred == 1)))
        fp = int(np.sum((y_true == 0) & (y_pred == 1)))
        tn = int(np.sum((y_true == 0) & (y_pred == 0)))
        fn = int(np.sum((y_true == 1) & (y_pred == 0)))

        precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        recall    = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1        = 2 * precision * recall / (precision + recall) if (precision + recall) > 0 else 0.0
        fpr       = fp / (fp + tn) if (fp + tn) > 0 else 0.0

        results.append({
            "threshold": t,
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "fpr": fpr,
            "tp": tp,
            "fp": fp,
            "tn": tn,
            "fn": fn,
        })

    return pd.DataFrame(results)


def print_results_table(df_results: pd.DataFrame):
    """Prints a clean, formatted table of threshold results."""
    sep = "=" * 90
    print(f"\n{sep}")
    print("                     THRESHOLD SWEEP ANALYSIS RESULTS")
    print(sep)
    header = (
        f"{'Threshold':>9} | {'Precision':>9} | {'Recall':>8} | {'F1-Score':>8} | "
        f"{'FPR':>7} | {'TP':>6} | {'FP':>6} | {'TN':>6} | {'FN':>6}"
    )
    print(header)
    print("-" * 90)

    for _, r in df_results.iterrows():
        marker = " <--" if abs(r["threshold"] - CURRENT_THRESHOLD) < 1e-4 else ""
        print(
            f"{r['threshold']:>9.2f} | {r['precision']:>9.4f} | {r['recall']:>8.4f} | "
            f"{r['f1']:>8.4f} | {r['fpr']:>7.4f} | {int(r['tp']):>6} | "
            f"{int(r['fp']):>6} | {int(r['tn']):>6} | {int(r['fn']):>6}{marker}"
        )
    print(sep)


def analyze_thresholds(df_results: pd.DataFrame):
    """
    Identifies:
      1. Threshold that maximizes F1-score
      2. Threshold that maximizes recall while keeping FPR < 10%
      3. Threshold that maximizes precision while keeping recall >= 0.5
    """
    # 1. Max F1
    max_f1_idx = df_results["f1"].idxmax()
    best_f1_row = df_results.loc[max_f1_idx]

    # 2. Max Recall with FPR < 0.10
    fpr_sub = df_results[df_results["fpr"] < 0.10]
    if not fpr_sub.empty:
        # If tie on recall, pick highest precision / lowest FPR
        max_recall = fpr_sub["recall"].max()
        cand = fpr_sub[fpr_sub["recall"] == max_recall]
        best_recall_fpr_row = cand.sort_values(by=["f1", "precision"], ascending=False).iloc[0]
    else:
        best_recall_fpr_row = None

    # 3. Max Precision with Recall >= 0.50
    rec_sub = df_results[df_results["recall"] >= 0.50]
    if not rec_sub.empty:
        max_prec = rec_sub["precision"].max()
        cand = rec_sub[rec_sub["recall"] >= 0.50]
        best_prec_rec_row = cand.sort_values(by=["precision", "f1"], ascending=False).iloc[0]
    else:
        best_prec_rec_row = None

    print("\n" + "=" * 90)
    print("                     OPTIMAL THRESHOLD IDENTIFICATION")
    print("=" * 90)

    print("\n1. Threshold Maximizing F1-Score:")
    print(f"   -> Threshold : {best_f1_row['threshold']:.2f}")
    print(f"      F1-Score  : {best_f1_row['f1']:.4f}")
    print(f"      Precision : {best_f1_row['precision']:.4f}")
    print(f"      Recall    : {best_f1_row['recall']:.4f}")
    print(f"      FPR       : {best_f1_row['fpr']:.4f} ({best_f1_row['fpr']*100:.2f}%)")
    print(f"      Counts    : TP={int(best_f1_row['tp'])}, FP={int(best_f1_row['fp'])}, TN={int(best_f1_row['tn'])}, FN={int(best_f1_row['fn'])}")

    print("\n2. Threshold Maximizing Recall with FPR < 10%:")
    if best_recall_fpr_row is not None:
        print(f"   -> Threshold : {best_recall_fpr_row['threshold']:.2f}")
        print(f"      Recall    : {best_recall_fpr_row['recall']:.4f}")
        print(f"      FPR       : {best_recall_fpr_row['fpr']:.4f} ({best_recall_fpr_row['fpr']*100:.2f}%)")
        print(f"      Precision : {best_recall_fpr_row['precision']:.4f}")
        print(f"      F1-Score  : {best_recall_fpr_row['f1']:.4f}")
    else:
        print("   -> No threshold satisfied FPR < 10%")

    print("\n3. Threshold Maximizing Precision with Recall >= 0.50:")
    if best_prec_rec_row is not None:
        print(f"   -> Threshold : {best_prec_rec_row['threshold']:.2f}")
        print(f"      Precision : {best_prec_rec_row['precision']:.4f}")
        print(f"      Recall    : {best_prec_rec_row['recall']:.4f}")
        print(f"      F1-Score  : {best_prec_rec_row['f1']:.4f}")
        print(f"      FPR       : {best_prec_rec_row['fpr']:.4f} ({best_prec_rec_row['fpr']*100:.2f}%)")
    else:
        print("   -> No threshold satisfied Recall >= 50%")

    # Compare with current threshold
    curr_row = df_results[abs(df_results["threshold"] - CURRENT_THRESHOLD) < 1e-4].iloc[0]
    print(f"\n[Comparison] Current Hardcoded Threshold ({CURRENT_THRESHOLD:.2f}):")
    print(f"      F1-Score  : {curr_row['f1']:.4f}")
    print(f"      Precision : {curr_row['precision']:.4f}")
    print(f"      Recall    : {curr_row['recall']:.4f}")
    print(f"      FPR       : {curr_row['fpr']:.4f} ({curr_row['fpr']*100:.2f}%)")
    print("=" * 90)

    # Recommend optimal threshold:
    # Balancing security (high recall) and operational noise (low FPR, high precision)
    # The max F1 threshold is our recommended target
    optimal_threshold = best_f1_row["threshold"]
    return optimal_threshold, best_f1_row


def generate_plot(df_results: pd.DataFrame, optimal_threshold: float):
    """
    Generates a precision-recall curve against threshold, saving to
    ai-engine/model/precision_recall_curve.png.
    """
    plt.figure(figsize=(10, 6), dpi=150)
    plt.style.use("seaborn-v0_8-whitegrid" if "seaborn-v0_8-whitegrid" in plt.style.available else "default")
    plt.grid(True, linestyle="--", alpha=0.6)

    # Plot Precision and Recall
    plt.plot(
        df_results["threshold"],
        df_results["precision"],
        marker="o",
        linewidth=2.2,
        color="#1f77b4",
        label="Precision",
    )
    plt.plot(
        df_results["threshold"],
        df_results["recall"],
        marker="s",
        linewidth=2.2,
        color="#ff7f0e",
        label="Recall",
    )
    plt.plot(
        df_results["threshold"],
        df_results["f1"],
        linestyle=":",
        linewidth=1.8,
        color="#2ca02c",
        alpha=0.75,
        label="F1-Score",
    )

    # Vertical line for Current Threshold
    plt.axvline(
        x=CURRENT_THRESHOLD,
        color="#d62728",
        linestyle="--",
        linewidth=1.8,
        label=f"Current Threshold ({CURRENT_THRESHOLD:.2f})",
    )

    # Vertical line for Optimal Threshold
    if abs(optimal_threshold - CURRENT_THRESHOLD) > 1e-4:
        plt.axvline(
            x=optimal_threshold,
            color="#9467bd",
            linestyle="-.",
            linewidth=2.0,
            label=f"Optimal Threshold ({optimal_threshold:.2f})",
        )
    else:
        plt.axvline(
            x=optimal_threshold,
            color="#9467bd",
            linestyle="-.",
            linewidth=2.0,
            label=f"Current is Optimal ({optimal_threshold:.2f})",
        )

    plt.title("Isolation Forest Risk Score Threshold Sweep\nPrecision, Recall & F1 vs. Decision Threshold", fontsize=13, fontweight="bold", pad=12)
    plt.xlabel("Risk Score Threshold (AI_RISK_THRESHOLD)", fontsize=11, labelpad=8)
    plt.ylabel("Metric Score [0.0 - 1.0]", fontsize=11, labelpad=8)
    plt.xticks(np.arange(0.10, 0.95, 0.05), fontsize=9)
    plt.yticks(np.arange(0.0, 1.05, 0.10), fontsize=9)
    plt.xlim(0.08, 0.92)
    plt.ylim(-0.02, 1.02)
    plt.legend(loc="best", frameon=True, fontsize=10)

    plt.tight_layout()
    plt.savefig(PLOT_FILE)
    plt.close()
    print(f"\n[+] Precision-Recall curve plot successfully saved to:\n    {PLOT_FILE}")


def main():
    df = load_artifacts()
    risk_scores = compute_all_risk_scores(df)
    y_true = df["label"].to_numpy(dtype=int)

    df_results = evaluate_threshold_sweep(y_true, risk_scores)
    print_results_table(df_results)

    optimal_threshold, _ = analyze_thresholds(df_results)
    generate_plot(df_results, optimal_threshold)


if __name__ == "__main__":
    main()
