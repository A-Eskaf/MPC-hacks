# Product Requirements Document — Fraud Hunter

**Project:** Fraud Hunter  
**Challenge:** Valsoft / MPC Hacks 2026  
**Deadline:** May 31, 2026, 11:30 AM  

---

## 1. Problem Statement

Payment fraud causes billions in annual losses. Frontline fraud analysts must review hundreds of flagged transactions per day with inconsistent tooling that:

- Buries high-risk transactions in noise
- Provides no signal explanation
- Gives no feedback mechanism to improve accuracy over time

Fraud Hunter solves this by combining algorithmic pre-scoring with a streamlined analyst review interface.

---

## 2. Users

| User | Description |
|------|-------------|
| **Fraud Analyst** | Primary user — reviews flagged transactions, approves / dismisses / escalates, uses keyboard shortcuts for speed |
| **Fraud Manager** | Reviews audit log, exports flagged CSV for downstream reporting |

---

## 3. Goals

| # | Goal | Success Metric |
|---|------|---------------|
| G1 | Flag the right transactions | Flag rate 5–10% of dataset |
| G2 | Explain every flag | 100% of flagged transactions have ≥ 1 human-readable reason code |
| G3 | Support analyst workflow | All review actions completable via keyboard alone |
| G4 | Feedback improves queue | Dismiss action reduces scores of similar-signal transactions |
| G5 | Zero-dependency startup | `pip install -r requirements.txt && python backend/app.py` works from a clean clone |

---

## 4. Success Metrics

| Metric | Target |
|--------|--------|
| Flag rate | 5–10% |
| Precision (analyst-confirmed / total flagged) | > 0.70 |
| Recall (high-risk confirmed / total high-risk) | > 0.75 |
| P95 API response time | < 200ms |
| Startup time (profiler + scorer) | < 10s on 1k rows |

---

## 5. Non-Goals

- No machine learning model training or inference
- No database persistence (in-memory state only)
- No user authentication / access control
- No real-time transaction ingestion (batch CSV only)
- No multi-currency support
- No mobile-responsive layout

---

## 6. Constraints

- Pure Python backend — no external ML frameworks
- CSV is the only data source
- Frontend must be served as static files by the same FastAPI process
- All thresholds must be data-driven and documented

---

## 7. Feature List

| ID | Feature | Priority |
|----|---------|----------|
| F1 | Algorithmic fraud scoring (7 signal families) | P0 |
| F2 | Transaction queue sorted by score | P0 |
| F3 | Per-transaction detail with signal breakdown | P0 |
| F4 | Review actions: approve / dismiss / escalate | P0 |
| F5 | Keyboard shortcuts (J/K/A/D/E/Z/?) | P0 |
| F6 | Feedback loop: score decay on dismiss | P1 |
| F7 | Audit log | P1 |
| F8 | CSV export of flagged transactions | P1 |
| F9 | Sensitivity slider (flag threshold) | P1 |
| F10 | Risk label filter chips | P1 |
| F11 | Card context panel (recent transactions) | P1 |
| F12 | Dataset profiler + docs | P2 |
