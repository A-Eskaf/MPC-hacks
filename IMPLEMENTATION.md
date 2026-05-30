# Implementation Notes — Fraud Hunter

## Backend model

The detector uses profile-calibrated thresholds and a dynamic cutoff:

1. `profiler.run_profiler()` computes distribution stats.
2. `thresholds.calibrate_and_apply(profile)` builds thresholds from those distributions.
3. `detector.score_transactions()` computes per-transaction family scores using strict past-only context for scoring.
4. `compute_flag_cutoff(scores, floor)` finds natural separation using second-derivative elbow detection.

## Temporal safety

Scoring only reads past data:

- Per-card baselines: past only
- Velocity windows: past only
- Merchant burst windows: past 24h only
- Sequence features: past only

Display context includes both before and after slices, but these are attached in a post-scoring phase only.

## Reason string enforcement

All human-readable reasons are built via `reason(template, **values)`, which raises on unfilled placeholders.

## Startup data-quality checks

Startup validates online/offline device/IP missingness consistency and logs warnings; affected rows have device/IP signals disabled rather than crashing the service.

## Frontend behavior

- Server-side query/filter/sort contract for queue retrieval
- Five context tabs in review panel
- Cost-aware cutoff tuning panel (display-level cutoff shift)
- Session feedback loop:
  - Dismiss: similar flagged rows are deprioritised
  - Escalate: similar flagged rows are prioritised
  - Undo: reverses local adjustments and latest audit entry

## Test coverage

`tests/test_detector.py` validates:

- Output schema and value ranges
- Dynamic cutoff correctness
- Numeric reason quality on high-risk rows
- Temporal leakage resistance
- Descending score ordering
