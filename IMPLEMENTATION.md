# Implementation Notes — Fraud Hunter

---

## Technology Choices

### Backend: Python + FastAPI

**Why FastAPI over Flask:**
- Automatic OpenAPI docs (useful during hackathon debugging)
- Pydantic validation without boilerplate
- Native async support (uvicorn)
- Serves static files natively — no Nginx needed

**Why no ML model:**
- Interpretability is a first-class requirement; rule-based signals produce explicit reason codes
- No training data available beyond the provided CSV
- Zero external model dependencies = zero-dependency startup

**Why in-memory state:**
- SQLite adds complexity and a migration story; overkill for 1,000 rows
- All state (review decisions, audit log) lives in Python dicts keyed by `transaction_id`
- Restart resets decisions — acceptable for a hackathon demo

### Frontend: React + Vite + Tailwind CSS v4

**Why Vite over CRA:**
- Sub-second dev HMR
- Native ES modules — no webpack config
- Vite 8 + rolldown bundler: 213 KB JS bundle in 258ms

**Why Tailwind v4:**
- `@tailwindcss/vite` plugin eliminates PostCSS config complexity
- JIT-only by default — no unused CSS

**Why pre-built static files:**
- Hackathon judges run `python backend/app.py`, not `npm run dev`
- FastAPI mounts `frontend/dist/` as a `StaticFiles` app at `/`
- React Router is not used — SPA served from root, no routing needed

---

## Architecture

```
┌────────────────────────────────────────────────────────────┐
│                     python backend/app.py                  │
│                                                            │
│  startup                                                   │
│   ├─ profiler.run_profiler("transactions.csv")             │
│   └─ detector.score_transactions("transactions.csv")       │
│        └─ _load_and_parse                                  │
│        └─ _build_*_baselines  (card/device/IP/merchant/cat)│
│        └─ _score_all          (7 signal families A–G)      │
│        └─ _rank_and_flag      (sort, set is_flagged)       │
│                                                            │
│  request                                                   │
│   GET /api/transactions  ──► in-memory list filter/sort    │
│   GET /api/stats         ──► aggregate counts              │
│   POST /api/review       ──► update _reviews               │
│   POST /api/feedback     ──► decay scores (−8) for similar │
│   GET /api/audit         ──► _audit_log list               │
│   GET /api/export        ──► stream transactions_flagged.csv│
│                                                            │
│  static                                                    │
│   GET /*  ──► frontend/dist/                               │
└────────────────────────────────────────────────────────────┘
```

---

## Fraud Scoring Design

### Score Accumulation

Each of the 7 families produces a score contribution capped at a family maximum:

```
total_score = min(100,
    cap(family_A, 25)   # amount anomaly
  + cap(family_B, 30)   # device/IP reuse
  + cap(family_C, 20)   # card velocity
  + cap(family_D, 15)   # geo anomaly
  + cap(family_E, 15)   # channel/device novelty
  + cap(family_F, 10)   # category novelty
  + cap(family_G, 15)   # merchant burst
)
```

Capping prevents a single dominant signal from overwhelming the score and allows multiple independent signals to combine meaningfully.

### Baseline Construction

Before scoring, the detector builds per-entity baselines from the full dataset using only prior transactions (transactions are processed in timestamp order within `_score_all`):

- **Card baselines:** median amount, MAD, prior categories, prior merchant countries, prior channels, prior devices
- **Device/IP baselines:** set of card IDs seen on each device/IP
- **Merchant baselines:** sorted list of `(timestamp, unique_card_count)` for burst detection
- **Category baselines:** per-category amount distribution

### Electronics / Gift Card Dampening

These categories have structurally high amounts (median $1,090 / $1,158). If Family A fires for a transaction in these categories AND no other signal fires, the score is capped at 10 to avoid systematically false-positive flagging of normal purchases.

---

## Key Tradeoffs

| Decision | Alternative | Reason Chosen |
|----------|-------------|---------------|
| In-memory baselines (full dataset) | Rolling window only past transactions | Simpler; for hackathon batch processing, full-dataset baselines are fine |
| MAD-based z-score | Standard z-score | MAD is robust to outliers; card amount distributions are skewed |
| Rolling 1h window for velocity | Fixed time buckets | Rolling windows catch bursts at any point, not just bucket boundaries |
| Pre-computed merchant burst | Real-time query | Avoids O(n²) re-scan per transaction |
| Threshold at 24 | Higher threshold | Calibrated to 7% flag rate from actual score distribution |

---

## Limitations

1. **In-memory only** — restart loses all review decisions
2. **Batch CSV** — no real-time ingestion
3. **No persistence** — transactions_flagged.csv is overwritten on every restart
4. **Single analyst** — no concurrent review conflict resolution
5. **Static thresholds** — no auto-calibration as dataset grows
6. **Family B (device reuse)** — dataset has 0 shared devices across cards; signal exists but won't fire on this dataset
7. **Family B (IP reuse)** — only 1 IP shared by 2 cards; fires at low intensity only

---

## Running Tests

```bash
pytest tests/ -v
```

Test coverage:
- `test_output_schema` — all required keys present in every row
- `test_flag_rate` — between 4% and 12%
- `test_high_score_has_reasons` — score ≥ 45 implies ≥ 1 reason code
- `test_high_score_amount_evidence` — amount anomaly carries supporting evidence
- `test_risk_label_consistency` — labels match score bands
- `test_is_flagged_matches_threshold` — is_flagged matches DEFAULT_FLAG_THRESHOLD
- `test_no_hardcoded_flags` — randomly perturbing scores doesn't break is_flagged logic
- `test_results_sorted` — output sorted descending by fraud_score
