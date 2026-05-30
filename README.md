# Fraud Hunter

A production-grade algorithmic fraud detection and analyst review dashboard built for **Valsoft / MPC Hacks 2026**.

---

## One-Command Startup

```bash
pip install -r requirements.txt && python backend/app.py
```

Open **http://localhost:8000** in your browser.

> **Note:** `npm run build` has already been run — `frontend/dist/` is committed. The FastAPI backend serves the pre-built React UI directly. No separate Node.js server needed.

---

## What Was Built

| Component | Description |
|-----------|-------------|
| `backend/profiler.py` | Dataset profiler — runs at startup, writes `docs/data_profile.md` with statistical baseline |
| `backend/thresholds.py` | All numeric thresholds in one place, calibrated from real data |
| `backend/detector.py` | Core fraud scoring engine — 7 signal families, pure algorithmic |
| `backend/app.py` | FastAPI server — 8 REST endpoints + serves pre-built React UI |
| `frontend/` | React + Tailwind CSS review dashboard |
| `tests/test_detector.py` | 8 pytest tests (all passing) |

---

## Detection Strategy

The detector runs **7 independent signal families** on each transaction. Each family contributes a capped score. Scores are summed; transactions above `DEFAULT_FLAG_THRESHOLD = 24` are flagged.

### Signal Families

| Family | Signal | Key Thresholds |
|--------|--------|---------------|
| A | Amount anomaly (MAD z-score + category percentile) | z-score ≥ 2.5 / category ≥ 88th pct |
| B | Device / IP reuse across cards | device ≥ 2 cards, IP ≥ 3 cards |
| C | Card velocity burst (rolling 1-hour window) | ≥ 4 transactions / 1h |
| D | Geographic anomaly (new merchant country) | first occurrence per card |
| E | Channel / device novelty | first time card uses a channel or device |
| F | Category novelty | first time card transacts in a merchant category |
| G | Merchant burst (unique cards per merchant per 24h) | ≥ 6 unique cards / 24h |

### Calibration

- Dataset: 1,000 transactions, 50 cards, 29 days
- Flag rate: **7.3% (73 transactions)**
- Risk label distribution: `critical` ≥ 65, `high` 45–64, `review` 24–44, `low` < 24
- All thresholds derived from the profiler's actual data statistics (see `docs/threshold_decisions.md`)

---

## Architecture

```
transactions.csv
      │
      ▼
profiler.py ──► docs/data_profile.md
      │
      ▼
detector.py  (7 signal families, per-card baselines)
      │
      ▼
app.py (FastAPI)
  ├── GET  /api/transactions  (filter, sort, score)
  ├── GET  /api/transaction/{id}
  ├── GET  /api/stats
  ├── POST /api/review         (approve | dismiss | escalate)
  ├── POST /api/feedback       (in-memory score decay on dismiss)
  ├── GET  /api/audit
  └── GET  /api/export
      │
      ▼
frontend/dist/ (React + Tailwind, pre-built, served as static)
  ├── TopBar     — stats strip, audit log toggle, export
  ├── Sidebar    — transaction queue, filter chips, threshold slider
  ├── ReviewPanel — amount, signals, card context, action buttons
  └── AuditLog   — chronological decision log
```

---

## API Reference

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/transactions` | All scored transactions (filter: `threshold`, `min_score`, `max_score`, `card_id`, `risk_label`) |
| GET | `/api/transaction/{tx_id}` | Single transaction with full evidence |
| GET | `/api/stats` | Aggregate counts |
| POST | `/api/review` | Record a decision (`approve` / `dismiss` / `escalate`) |
| POST | `/api/feedback` | Apply score decay to similar-signal transactions |
| GET | `/api/audit` | Chronological decision history |
| GET | `/api/export` | Download `transactions_flagged.csv` |

---

## Keyboard Shortcuts (Dashboard)

| Key | Action |
|-----|--------|
| `J` | Next transaction |
| `K` | Previous transaction |
| `A` | Approve selected |
| `D` | Dismiss selected |
| `E` | Escalate selected |
| `Z` | Undo last feedback adjustment |
| `?` | Toggle keyboard help |

---

## Running Tests

```bash
pytest tests/ -v
```

All 8 tests pass: schema, flag rate, score–reasons consistency, threshold alignment, sorted output, no hardcoded flags.

---

## Project Structure

```
FraudHunter/
├── transactions.csv
├── transactions_flagged.csv      # auto-generated on startup
├── requirements.txt
├── backend/
│   ├── app.py
│   ├── detector.py
│   ├── profiler.py
│   └── thresholds.py
├── tests/
│   └── test_detector.py
├── frontend/
│   ├── dist/                     # pre-built, served by FastAPI
│   ├── src/
│   │   ├── App.jsx
│   │   ├── api.js
│   │   ├── components/
│   │   │   ├── TopBar.jsx
│   │   │   ├── Sidebar.jsx
│   │   │   ├── ReviewPanel.jsx
│   │   │   └── AuditLog.jsx
│   │   └── hooks/
│   │       ├── useKeyboardNav.js
│   │       └── useFeedbackLoop.js
│   └── package.json
└── docs/
    ├── data_profile.md
    ├── threshold_decisions.md
    ├── rule_design.md
    └── detection_summary.md
```

---

## Future Work

- Persistent storage (SQLite / PostgreSQL) for review state
- ML-assisted re-ranking (XGBoost on scored features)
- Real-time streaming ingestion (Kafka / WebSocket)
- Multi-analyst assignment and conflict resolution
- Explainability export (SHAP values, PDF report)
