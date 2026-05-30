# Fraud Hunter

Fraud Hunter is an algorithmic fraud detection and analyst review dashboard built for the Valsoft / MPC Hacks challenge.

## One-command startup

```bash
pip install -r requirements.txt && python backend/app.py
```

Open <http://localhost:8000>.

## Core detection model

- No target fraud-rate assumptions are used.
- Thresholds are calibrated from profiler distributions.
- The flag cutoff is computed from score-shape (elbow/inflection) with a hard floor.
- Score families are capped to prevent double-counting.

Implemented score families:

- Amount anomaly
- Device/IP infrastructure reuse
- Card velocity burst
- Geographic anomaly
- Merchant burst
- Sequence-pattern signals

## API overview

- GET `/api/transactions`
  - Supports server-side `q`, `risk_label`, `channel`, `is_flagged`, `min_score`, `max_score`, `card_id`, `sort`, `cutoff`
- GET `/api/transaction/{tx_id}`
- GET `/api/stats`
- POST `/api/review`
- POST `/api/review/undo`
- POST `/api/feedback`
- GET `/api/audit`
- GET `/api/audit/export`
- GET `/api/export`

## Frontend workflow

- Queue with active and deprioritised sections
- Five context tabs in Review Panel: Card, Device, IP, Merchant, Timeline
- Cost-aware cutoff tuning panel
- Full keyboard flow: `J/K/A/D/E/Z`, `/`, `Escape`, `1-5`, `←/→`, `?`
- Audit log with feedback impact and CSV export

## Tests

```bash
pytest tests/ -v
```

Current suite validates schema integrity, dynamic cutoff consistency, numeric reason quality, temporal-leakage safety, and score ordering.
