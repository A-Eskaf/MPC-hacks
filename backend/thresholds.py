"""
thresholds.py — All numeric thresholds for Fraud Hunter detector.

Every value here was derived from the profiler output in docs/data_profile.md.
See docs/threshold_decisions.md for full reasoning per threshold.

Dataset context (from profiler):
  - 1000 txns, 50 cards, 29 days (2026-04-25 to 2026-05-24)
  - Amount: median=28, p90=107, p95=200, p99=1034, max=1900
  - Card 1h velocity: mean=2.16, p95=9.1, p99=10.5, max=11
  - Card 24h velocity: p95=10.1, p99=12.0, max=12
  - Shared devices (>1 card): 0  — no cross-card device reuse in this dataset
  - Shared IPs (>1 card): 1 IP  — minimal IP reuse
  - Merchant burst 24h: p95=6.0, p99=7.2, max=8 (QuickPay Online)
  - Categories with structurally high amounts: electronics (median=1090),
    gift_card (median=1158) — do NOT penalise alone; require corroboration
  - 48 of 50 cards have cross-country transactions — normal; penalise only
    truly new countries for the card
"""

# ---------------------------------------------------------------------------
# Family A — Per-card amount anomaly  (score cap = 25)
# ---------------------------------------------------------------------------

# MAD-based z-score thresholds (robust_z = |amount - median| / (1.4826 * MAD))
# The 1.4826 constant makes MAD comparable to sigma for normal distributions.
# We set suspicious at 2.5 sigma: most card histories are tight, so a 2.5-sigma
# hit is already unusual. High at 3.5 sigma (very rare for an honest txn).
CARD_AMOUNT_ZSCORE_SUSPICIOUS = 2.5   # → contributes ~10 pts toward Family A
CARD_AMOUNT_ZSCORE_HIGH       = 3.5   # → contributes ~20 pts toward Family A

# Category-level percentile (amount vs. all txns in that merchant_category).
# Using 0.88 so ~12 % of txns in each category exceed it — small enough to
# matter but not so tight we double-fire on every normal purchase in a broad
# category.
CATEGORY_AMOUNT_PERCENTILE_HIGH = 0.88   # → adds +5 pts to Family A
CATEGORY_AMOUNT_PERCENTILE_VERY_HIGH = 0.95  # → adds +10 pts to Family A

# Categories where a high amount is structurally normal and should NOT fire
# Family A alone — must be combined with at least one other scored signal.
# Derived from profiler: electronics median=$1090, gift_card median=$1158,
# travel only 1 txn at $614.
HIGH_AMOUNT_NORMAL_CATEGORIES = {"electronics", "gift_card", "travel"}

# Minimum number of prior transactions for this card before using card-level
# baseline; below this, fall back to global+category baselines only.
CARD_MIN_TXN_FOR_BASELINE = 3

# Score points for Family A sub-signals (summed, then capped at CAP_AMOUNT_FAMILY)
SCORE_AMOUNT_ZSCORE_SUSPICIOUS  = 10   # MAD z ≥ 2.5
SCORE_AMOUNT_ZSCORE_HIGH        = 20   # MAD z ≥ 3.5
SCORE_AMOUNT_CAT_HIGH           = 5    # above 88th pct in category
SCORE_AMOUNT_CAT_VERY_HIGH      = 10   # above 95th pct in category

# ---------------------------------------------------------------------------
# Family B — Cross-card device / IP reuse  (score cap = 30)
# ---------------------------------------------------------------------------

# Profiler found: 0 devices shared across cards; 1 IP shared by 2 cards.
# The thresholds below are set conservatively: even 1 shared device is worth
# noting (it did not occur in this dataset, so score will be low here).
DEVICE_UNIQUE_CARDS_REVIEW = 2    # device seen on ≥ 2 distinct cards
DEVICE_UNIQUE_CARDS_HIGH   = 4    # device seen on ≥ 4 distinct cards

# IPs can be shared legitimately (NAT, public Wi-Fi) — require higher count.
IP_UNIQUE_CARDS_REVIEW = 3        # p99 of dataset = 1 card/IP; 3 is anomalous
IP_UNIQUE_CARDS_HIGH   = 5

SCORE_DEVICE_REVIEW = 10
SCORE_DEVICE_HIGH   = 25
SCORE_IP_REVIEW     = 5
SCORE_IP_HIGH       = 15

# When both device AND IP fire for the same transaction at HIGH, reduce IP
# contribution to avoid double-scoring the same cluster.
DEVICE_IP_OVERLAP_DISCOUNT = 0.5   # multiply IP contribution by this factor

# ---------------------------------------------------------------------------
# Family C — Card velocity burst  (score cap = 20)
# ---------------------------------------------------------------------------

# From profiler: most cards have max 1h = 1–2 txn.
# Only card_049 (11), card_023 (10), card_038 (10), card_042 (8) had bursts.
# p95 of per-card max 1h = 9.1; however p95 is skewed by those outliers.
# The typical card has max 1h ≈ 2, so ≥ 5 in an hour is clearly anomalous.
CARD_TXN_COUNT_1H_SUSPICIOUS = 4    # ≥ 4 txn in the past 60 min → suspicious
CARD_TXN_COUNT_1H_HIGH       = 8    # ≥ 8 txn in the past 60 min → high
                                    # (matches card_042 threshold; 049/023/038 exceed)

# Device velocity (online channel only).
# Device p95 1h = 2.0, p99 = 10.05 (driven by same burst cards sharing device).
DEVICE_TXN_COUNT_1H_SUSPICIOUS = 4

SCORE_CARD_VEL_SUSPICIOUS  = 12
SCORE_CARD_VEL_HIGH        = 25   # enough to flag on its own (threshold is 24)
SCORE_DEVICE_VEL_SUSPICIOUS = 5

# ---------------------------------------------------------------------------
# Family D — Geographic anomaly  (score cap = 15)
# ---------------------------------------------------------------------------

# 48 of 50 cards have cross-country transactions — cross-country is NORMAL.
# Signal should fire only when the merchant_country is NEW for this card
# (never seen in the card's prior history, not including current txn).
# For a NEW country: modest score alone; higher when combined with other signals.
SCORE_GEO_NEW_COUNTRY           = 8    # first time card uses this merchant_country
SCORE_GEO_CARDHOLDER_MISMATCH   = 3    # cardholder_country ≠ merchant_country,
                                        # even for known countries (adds on top)

# ---------------------------------------------------------------------------
# Family E — Channel / device novelty  (score cap = 15)
# ---------------------------------------------------------------------------

# New channel for this card (first time using online / atm / in_person).
# Most cards already use 2–3 channels, so "new channel" is somewhat common
# early in card history — only relevant when card has ≥ baseline txns.
SCORE_NEW_CHANNEL = 5

# New device_id for this card (online txns only).
# Cards average 2 unique devices — a new device alone is weak.
SCORE_NEW_DEVICE = 4

# Bonus when new device + online + high amount in same transaction.
SCORE_NEW_DEVICE_HIGH_AMOUNT_BONUS = 6   # added on top of SCORE_NEW_DEVICE

# "High amount" threshold for the bonus above (global p90 = 107).
NEW_DEVICE_HIGH_AMOUNT_THRESHOLD = 107.0

# ---------------------------------------------------------------------------
# Family F — Merchant category novelty  (score cap = 10)
# ---------------------------------------------------------------------------

# First time card transacts in this merchant_category.
SCORE_CATEGORY_NOVEL = 4

# High-risk categories: electronics (8 txns, median $1090) and gift_card
# (7 txns, median $1158) are rare AND high-value. A card's first txn in
# either carries elevated risk vs. a first restaurant visit.
# Derived from profiler: these two categories have median > $1000 and
# combined represent < 1.5% of all transactions.
HIGH_RISK_CATEGORIES = {"electronics", "gift_card"}
SCORE_CATEGORY_NOVEL_HIGH_RISK = 8    # replaces (not adds to) SCORE_CATEGORY_NOVEL

# ---------------------------------------------------------------------------
# Family G — Merchant burst (cross-card, 24h)  (score cap = 15)
# ---------------------------------------------------------------------------

# From profiler: QuickPay Online = 8 unique cards/24h (highest in dataset).
# p95 of all merchants = 6.0, p99 = 7.2.
# ≥ 6 unique cards in 24h is above p95 and worth flagging.
MERCHANT_UNIQUE_CARDS_24H_SUSPICIOUS = 6    # above p95
MERCHANT_UNIQUE_CARDS_24H_HIGH       = 8    # p99+ (matches QuickPay max)

SCORE_MERCHANT_BURST_SUSPICIOUS = 8
SCORE_MERCHANT_BURST_HIGH       = 15

# ---------------------------------------------------------------------------
# Score caps per signal family  (prevent double-counting)
# ---------------------------------------------------------------------------

CAP_AMOUNT_FAMILY    = 25
CAP_DEVICE_IP_FAMILY = 30
CAP_VELOCITY_FAMILY  = 20
CAP_GEO_FAMILY       = 15
CAP_CHANNEL_FAMILY   = 15   # Family E
CAP_CATEGORY_FAMILY  = 10   # Family F
CAP_MERCHANT_FAMILY  = 15   # Family G
# Theoretical max = 130; clipped to 100 after summation.

# ---------------------------------------------------------------------------
# Global flag threshold
# ---------------------------------------------------------------------------

# A transaction is is_flagged when fraud_score ≥ this value.
# Calibrated from profiler: threshold=24 gives ~70 flags (7%) on the 1000-row
# dataset. Can be overridden via the sensitivity slider in the UI.
DEFAULT_FLAG_THRESHOLD = 24

# Risk label bands
# Risk label bands — calibrated to the actual score distribution.
# DEFAULT_FLAG_THRESHOLD = 24 aligns with the bottom of "review".
RISK_LABEL_BANDS = {
    "low":      (0,  23),
    "review":   (24, 44),
    "high":     (45, 64),
    "critical": (65, 100),
}
