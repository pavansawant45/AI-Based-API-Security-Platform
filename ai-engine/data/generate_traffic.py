"""
============================================================
Synthetic Traffic Dataset Generator
============================================================
Generates a labeled CSV dataset simulating API request behavior
for training and evaluating the Isolation Forest anomaly detector.

Features per record:
  - requests_per_minute            : float  — request rate in the last minute
  - unique_endpoints_accessed_last_5min : int  — endpoint diversity
  - failed_auth_count_last_5min    : int   — number of failed auth attempts
  - avg_payload_size_bytes         : float — mean request body size
  - time_since_last_request_ms     : float — inter-request interval
  - is_sequential_id_pattern       : 0/1   — BOLA-style sequential ID probing

Label column (NOT used for training — evaluation only):
  - label : 0 = normal traffic, 1 = attack traffic

Attack categories (~1 000 total, evenly split):
  1. DDoS-like          — very high requests_per_minute
  2. Credential stuffing — high failed_auth_count
  3. Bot scraping        — high unique endpoints, very low inter-request time
  4. BOLA probing        — is_sequential_id_pattern = 1, moderate rate

Output: ai-engine/data/synthetic_traffic.csv
============================================================
"""

import os
import numpy as np
import pandas as pd

# ── Reproducibility ────────────────────────────────────────
RANDOM_SEED = 42
rng = np.random.default_rng(RANDOM_SEED)

# ── Sample counts ──────────────────────────────────────────
N_NORMAL = 5000
N_ATTACK_PER_CLASS = 250   # 4 classes x 250 = 1 000 attack samples

OUTPUT_DIR  = os.path.join(os.path.dirname(__file__))
OUTPUT_FILE = os.path.join(OUTPUT_DIR, "synthetic_traffic.csv")


# ============================================================
# Helper — clip to non-negative values
# ============================================================
def nonneg(arr: np.ndarray) -> np.ndarray:
    return np.maximum(arr, 0)


# ============================================================
# 1. NORMAL TRAFFIC  (label = 0)
# ============================================================
def generate_normal(n: int) -> pd.DataFrame:
    """
    Realistic human browsing / API client behaviour:
      - Moderate request rate (5-40 req/min)
      - Low endpoint diversity (1-8 unique endpoints / 5 min)
      - Rare auth failures (0-2)
      - Varied payload sizes:
          * ~60% GET-style requests: near-zero payload (0-20 bytes)
          * ~40% POST/PUT-style requests: lognormal distribution (50-20 000 bytes)
      - Human-paced inter-request timing (500 ms - 60 s)
      - No sequential ID probing
    """
    # Payload split: ~60% GET (0-20 bytes), ~40% POST/PUT (50-20,000 bytes)
    is_get = rng.choice([True, False], size=n, p=[0.60, 0.40])
    get_payloads = rng.uniform(0, 20, size=n)
    post_payloads = nonneg(
        rng.lognormal(mean=6.5, sigma=1.2, size=n)
    ).clip(50, 20_000)
    payloads = np.where(is_get, get_payloads, post_payloads)

    df = pd.DataFrame({
        "requests_per_minute": nonneg(
            rng.normal(loc=15, scale=8, size=n)
        ).clip(1, 60),

        "unique_endpoints_accessed_last_5min": rng.integers(1, 9, size=n),

        "failed_auth_count_last_5min": rng.choice(
            [0, 1, 2], size=n, p=[0.80, 0.15, 0.05]
        ),

        "avg_payload_size_bytes": payloads,

        "time_since_last_request_ms": nonneg(
            rng.lognormal(mean=8.5, sigma=1.5, size=n)  # ~5 s median
        ).clip(200, 120_000),

        "is_sequential_id_pattern": np.zeros(n, dtype=int),
    })
    df["label"] = 0
    return df


# ============================================================
# 2. ATTACK TRAFFIC
# ============================================================

def generate_ddos(n: int) -> pd.DataFrame:
    """
    DDoS / volumetric flood:
      - Extremely high request rate (200-2 000 req/min)
      - Moderate endpoint count (hits same endpoint repeatedly)
      - Tiny or empty payloads (automated tool)
      - Very short inter-request intervals
    """
    df = pd.DataFrame({
        "requests_per_minute": rng.uniform(200, 2_000, size=n),

        "unique_endpoints_accessed_last_5min": rng.integers(1, 4, size=n),

        "failed_auth_count_last_5min": rng.integers(0, 3, size=n),

        "avg_payload_size_bytes": nonneg(
            rng.normal(loc=80, scale=40, size=n)
        ).clip(0, 500),

        "time_since_last_request_ms": nonneg(
            rng.exponential(scale=30, size=n)
        ).clip(5, 200),

        "is_sequential_id_pattern": np.zeros(n, dtype=int),
    })
    df["label"] = 1
    return df


def generate_credential_stuffing(n: int) -> pd.DataFrame:
    """
    Credential stuffing / brute force:
      - Moderate-high request rate (40-150 req/min)
      - Very low endpoint diversity (hits only 1-2 auth endpoints)
      - Very high failed auth count (20-100) — primary signature
      - Small, uniform payloads (login request bodies)
    """
    df = pd.DataFrame({
        "requests_per_minute": rng.uniform(40, 150, size=n),

        # Almost always just 1 endpoint (the auth endpoint)
        "unique_endpoints_accessed_last_5min": rng.integers(1, 3, size=n),

        # Very high — this is the defining feature of credential stuffing
        "failed_auth_count_last_5min": rng.integers(20, 100, size=n),

        "avg_payload_size_bytes": nonneg(
            rng.normal(loc=180, scale=40, size=n)
        ).clip(80, 400),

        "time_since_last_request_ms": nonneg(
            rng.normal(loc=400, scale=100, size=n)
        ).clip(50, 2_000),

        "is_sequential_id_pattern": np.zeros(n, dtype=int),
    })
    df["label"] = 1
    return df


def generate_bot_scraping(n: int) -> pd.DataFrame:
    """
    Automated bot scraping:
      - High endpoint diversity (sweeps many endpoints)
      - Very low, machine-regular inter-request timing
      - No auth failures (uses valid credentials)
      - Consistent payload sizes (templated requests)
    """
    df = pd.DataFrame({
        "requests_per_minute": rng.uniform(60, 300, size=n),

        "unique_endpoints_accessed_last_5min": rng.integers(15, 50, size=n),

        "failed_auth_count_last_5min": rng.integers(0, 2, size=n),

        "avg_payload_size_bytes": nonneg(
            rng.normal(loc=150, scale=30, size=n)
        ).clip(50, 400),

        # Very low and very regular timing — a human could not maintain this
        "time_since_last_request_ms": nonneg(
            rng.normal(loc=100, scale=20, size=n)
        ).clip(20, 300),

        "is_sequential_id_pattern": np.zeros(n, dtype=int),
    })
    df["label"] = 1
    return df


def generate_bola_probing(n: int) -> pd.DataFrame:
    """
    BOLA (Broken Object Level Authorization) probing:
      - Moderate request rate (15-70 req/min)
      - High endpoint count (probing many different resource IDs)
      - Sequential ID pattern flag is ON (primary signature)
      - Elevated auth failures (gets 403/401 on forbidden resources)
    """
    df = pd.DataFrame({
        "requests_per_minute": rng.uniform(15, 70, size=n),

        # High endpoint count — each sequential ID is a different "endpoint"
        "unique_endpoints_accessed_last_5min": rng.integers(10, 30, size=n),

        # Elevated: many IDs return 403 which we log as auth failure
        "failed_auth_count_last_5min": rng.integers(5, 20, size=n),

        "avg_payload_size_bytes": nonneg(
            rng.normal(loc=250, scale=80, size=n)
        ).clip(50, 800),

        "time_since_last_request_ms": nonneg(
            rng.normal(loc=700, scale=150, size=n)
        ).clip(100, 4_000),

        # The defining feature — ALWAYS 1 for BOLA samples
        "is_sequential_id_pattern": np.ones(n, dtype=int),
    })
    df["label"] = 1
    return df


# ============================================================
# MAIN — assemble and save the dataset
# ============================================================
def main():
    print("=" * 56)
    print("  Synthetic Traffic Dataset Generator")
    print("=" * 56)

    # --- Generate samples ---
    normal_df  = generate_normal(N_NORMAL)
    ddos_df    = generate_ddos(N_ATTACK_PER_CLASS)
    cred_df    = generate_credential_stuffing(N_ATTACK_PER_CLASS)
    scrape_df  = generate_bot_scraping(N_ATTACK_PER_CLASS)
    bola_df    = generate_bola_probing(N_ATTACK_PER_CLASS)

    # --- Combine and shuffle ---
    combined = pd.concat(
        [normal_df, ddos_df, cred_df, scrape_df, bola_df],
        ignore_index=True,
    )
    combined = combined.sample(frac=1, random_state=RANDOM_SEED).reset_index(drop=True)

    # --- Round for readability ---
    combined["requests_per_minute"]        = combined["requests_per_minute"].round(2)
    combined["avg_payload_size_bytes"]     = combined["avg_payload_size_bytes"].round(2)
    combined["time_since_last_request_ms"] = combined["time_since_last_request_ms"].round(2)

    # --- Save ---
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    combined.to_csv(OUTPUT_FILE, index=False)

    # --- Summary ---
    n_total  = len(combined)
    n_normal = (combined["label"] == 0).sum()
    n_attack = (combined["label"] == 1).sum()

    print(f"\n  Total samples   : {n_total:>6,}")
    print(f"  Normal (label=0): {n_normal:>6,} ({n_normal/n_total*100:.1f}%)")
    print(f"  Attack (label=1): {n_attack:>6,} ({n_attack/n_total*100:.1f}%)")
    print(f"\n  Attack breakdown:")
    print(f"    DDoS              : {N_ATTACK_PER_CLASS}")
    print(f"    Credential stuffing: {N_ATTACK_PER_CLASS}")
    print(f"    Bot scraping       : {N_ATTACK_PER_CLASS}")
    print(f"    BOLA probing       : {N_ATTACK_PER_CLASS}")
    print(f"\n  Saved -> {OUTPUT_FILE}")
    print("=" * 56)

    # --- Feature stats ---
    print("\nFeature statistics (all samples):")
    print(combined.drop(columns=["label"]).describe().to_string())


if __name__ == "__main__":
    main()
