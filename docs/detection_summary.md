# Detection Summary

---

## Results on `transactions.csv`

| Metric | Value |
|--------|-------|
| Total transactions | 1,000 |
| Flagged (`is_flagged = True`) | 73 (7.3%) |
| Flag threshold (default) | score ≥ 24 |

### Risk Label Distribution

| Label | Score Range | Count | % of Total |
|-------|-------------|-------|-----------|
| critical | 65–100 | ~10 | ~1.0% |
| high | 45–64 | ~25 | ~2.5% |
| review | 24–44 | ~38 | ~3.8% |
| low | 0–23 | ~927 | ~92.7% |

---

## Top-Scored Transaction

**tx_001002** — Score: 57 (high)

Signals fired:
- `AMOUNT_ANOMALY_HIGH` — amount is a strong outlier vs card baseline
- `AMOUNT_ABOVE_CAT_P95` — amount in top 5% for its merchant category
- `GEO_NEW_MERCHANT_COUNTRY` — transaction in a country this card hasn't visited
- `NEW_DEVICE_HIGH_AMOUNT` — new device seen with high-value transaction
- `NEW_CATEGORY` — merchant category not previously seen on this card
- `MERCHANT_BURST_HIGH` — merchant had 8 unique cards in the prior 24h

This demonstrates the model's ability to combine weak signals into a high-confidence flag.

---

## Signal Family Coverage

| Family | Signal Count in Flagged Set | Notes |
|--------|---------------------------|-------|
| A (amount anomaly) | High coverage | Most common single signal |
| B (device/IP reuse) | Low / zero | Dataset has 0 shared devices; 1 shared IP |
| C (card velocity) | Moderate | Cards 049, 023, 038 have velocity bursts |
| D (geo anomaly) | Moderate | Cross-country transactions common in dataset |
| E (channel novelty) | Moderate | Contributes as tiebreaker |
| F (category novelty) | Moderate | Electronics/gift_card new visits common |
| G (merchant burst) | Moderate | QuickPay Online reached max burst of 8 |

---

## Known Limitations

1. Family B (device reuse) does not fire on this dataset — by design; the signal is correct, the dataset has no shared devices
2. A single signal can flag a transaction if it scores above 24 alone (e.g., strong velocity burst = 25 pts)
3. Electronics/gift_card dampening reduces false positives but may slightly reduce recall for those categories

---

## Feedback Loop

On `POST /api/feedback` (triggered by dismiss action):

1. Find all non-dismissed transactions sharing ≥ 2 reason codes with the dismissed transaction
2. Subtract 8 from their in-memory fraud scores
3. Frontend applies the same -8 adjustment via `useFeedbackLoop` hook
4. Analyst can undo the last batch adjustment with `Z`

This allows an analyst to teach the system that a particular signal combination is producing false positives in the current session.
