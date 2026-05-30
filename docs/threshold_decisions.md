# Threshold Decisions

All numeric thresholds live in `backend/thresholds.py`.  
Every value below is justified by statistics from `docs/data_profile.md`.

---

## Amount Anomaly (Family A)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `CARD_AMOUNT_ZSCORE_SUSPICIOUS` | 2.5 | MAD z-score — ~2.5σ captures outliers while staying above noise floor |
| `CARD_AMOUNT_ZSCORE_HIGH` | 3.5 | Strong outlier — rare in normal spending |
| `SCORE_AMOUNT_ZSCORE_SUSPICIOUS` | 10 | Moderate contribution; allows other signals to combine |
| `SCORE_AMOUNT_ZSCORE_HIGH` | 20 | Near-cap contribution for strong outlier |
| `CATEGORY_AMOUNT_PERCENTILE_HIGH` | 0.88 | 88th pct — above typical spend within category |
| `CATEGORY_AMOUNT_PERCENTILE_VERY_HIGH` | 0.95 | 95th pct — clear anomaly even within category |
| `SCORE_AMOUNT_CAT_HIGH` | 5 | Small additive; reinforces z-score signal |
| `SCORE_AMOUNT_CAT_VERY_HIGH` | 10 | Stronger additive for combined signal |
| `CAP_AMOUNT_FAMILY` | 25 | Prevents amount alone from triggering flag |

### Electronics / Gift Card Dampening

`HIGH_AMOUNT_NORMAL_CATEGORIES = {"electronics", "gift_card", "travel"}`

Electronics median: $1,090 · Gift card median: $1,158. These categories are structurally high. If the amount signal fires for these categories AND no other signal fires, the Family A contribution is capped at 10. This prevents systematically flagging ~200 normal electronics purchases.

---

## Device / IP Reuse (Family B)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `DEVICE_UNIQUE_CARDS_REVIEW` | 2 | Device shared by 2 cards is unusual |
| `DEVICE_UNIQUE_CARDS_HIGH` | 4 | Likely device skimmer or synthetic account ring |
| `IP_UNIQUE_CARDS_REVIEW` | 3 | IP shared by 3+ cards suggests shared network or bot |
| `IP_UNIQUE_CARDS_HIGH` | 5 | Strong signal of coordinated fraud |
| `CAP_DEVICE_IP_FAMILY` | 30 | Higher cap — device/IP reuse is a reliable signal when it fires |

Dataset note: 0 devices shared across cards; 1 IP shared by 2 cards. Family B exists in the model for generality.

---

## Card Velocity (Family C)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `CARD_TXN_COUNT_1H_SUSPICIOUS` | 4 | Profiler: card 1h velocity p95 = 9.1; 4 captures mid-range bursts |
| `CARD_TXN_COUNT_1H_HIGH` | 8 | Near p99 — extreme burst |
| `SCORE_CARD_VEL_SUSPICIOUS` | 12 | Moderate — combine with other signals |
| `SCORE_CARD_VEL_HIGH` | 25 | Near-cap — velocity burst alone approaches review threshold |
| `CAP_VELOCITY_FAMILY` | 20 | Prevents velocity bursts from auto-flagging solo |

---

## Geo Anomaly (Family D)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `SCORE_GEO_NEW_COUNTRY` | 12 | New merchant country is meaningful but not definitive alone |
| `CAP_GEO_FAMILY` | 15 | Moderate cap; works best in combination |

---

## Channel / Device Novelty (Family E)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `SCORE_CHANNEL_NOVEL` | 8 | New channel is a weak-moderate signal |
| `SCORE_DEVICE_NOVEL` | 8 | New device is a weak-moderate signal |
| `SCORE_DEVICE_NOVEL_HIGH_AMOUNT` | 12 | New device + high amount: elevated risk |
| `CAP_CHANNEL_FAMILY` | 15 | Low cap; most value is as a tiebreaker |

---

## Category Novelty (Family F)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `SCORE_CATEGORY_NOVEL` | 8 | New category adds marginal risk |
| `SCORE_CATEGORY_NOVEL_HIGH_RISK` | 10 | `electronics` and `gift_card` are high-value targets |
| `CAP_CATEGORY_FAMILY` | 10 | Low cap; pure novelty without amount signal is weak |
| `HIGH_RISK_CATEGORIES` | `{"electronics", "gift_card"}` | High liquidation value, common in card-not-present fraud |

---

## Merchant Burst (Family G)

| Threshold | Value | Justification |
|-----------|-------|---------------|
| `MERCHANT_UNIQUE_CARDS_24H_SUSPICIOUS` | 6 | Profiler: merchant 24h burst p95 = 6.0 — at boundary |
| `MERCHANT_UNIQUE_CARDS_24H_HIGH` | 8 | Profiler: max = 8 (QuickPay Online) — top of range |
| `SCORE_MERCHANT_BURST_SUSPICIOUS` | 8 | Moderate additive |
| `SCORE_MERCHANT_BURST_HIGH` | 15 | Near-cap — extreme burst suggests compromise |
| `CAP_MERCHANT_FAMILY` | 15 | Matches HIGH score ceiling |

---

## Flag Threshold

| Parameter | Value | Justification |
|-----------|-------|---------------|
| `DEFAULT_FLAG_THRESHOLD` | 24 | Score distribution analysis: 7.3% of transactions score ≥ 24 (73/1000) |

Score distribution at calibration:
- ≥ 45 (high/critical): ~3.5%
- 24–44 (review): ~3.8%
- < 24 (low): ~92.7%

---

## Risk Label Bands

```python
RISK_LABEL_BANDS = {
    "low":      (0,  23),
    "review":   (24, 44),
    "high":     (45, 64),
    "critical": (65, 100),
}
```

Bands chosen so that:
- `review` starts at flag threshold
- `high` triggers at roughly 2× the flag threshold
- `critical` is reserved for multi-signal, high-score transactions
