# Threshold Decisions

All runtime thresholds are profile-derived in `backend/thresholds.py` via `calibrate(profile)`.

## Principles

- No threshold uses an expected fraud percentage.
- No percentile is derived from a quota target.
- Floor values are safety guards only when data distributions are sparse.

## Derived groups

- Amount anomaly thresholds:
  - Fixed statistical conventions for robust outlier detection (`z=2.5`, `z=3.5`)
  - Category high amount percentile from profile (`category_amount_high_pct`)

- Device/IP reuse thresholds:
  - `device_*` from device->unique-card count distribution percentiles
  - `ip_*` from IP->unique-card count distribution percentiles
  - High IP risk requires low device diversity

- Velocity and burst thresholds:
  - Card 1h velocity thresholds from card max-1h distribution
  - Merchant 24h burst thresholds from merchant burst distribution
  - Temporal concentration threshold from +/-30m card-count distribution

- Score caps:
  - Per-family caps (`amount`, `device_ip`, `velocity`, `geo`, `merchant`, `sequence`)
  - Prevent double-counting correlated signals

- Flag cutoff:
  - Computed from score distribution shape (elbow/inflection)
  - Clamped by `flag_floor`

## Risk labels

Risk label bands are score-interval based and independent of flagged-count outcomes.
