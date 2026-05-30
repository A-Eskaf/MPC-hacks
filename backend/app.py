"""
app.py — Fraud Hunter FastAPI backend.

Serves the scored transactions API and pre-built React frontend (frontend/dist/).

One-command startup:
    python backend/app.py
    → http://localhost:8000
"""

from __future__ import annotations

import csv
import io
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# Ensure backend/ modules are importable
sys.path.insert(0, os.path.dirname(__file__))

from profiler import run_profiler
from detector import score_transactions
import thresholds as T

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

BASE_DIR     = Path(__file__).parent.parent
TRANSACTIONS = BASE_DIR / "transactions.csv"
FLAGGED_CSV  = BASE_DIR / "transactions_flagged.csv"
STATIC_DIR   = BASE_DIR / "frontend" / "dist"

# ---------------------------------------------------------------------------
# App initialisation
# ---------------------------------------------------------------------------

app = FastAPI(
    title="Fraud Hunter API",
    description="Fraud detection and review dashboard for Valsoft MPC Hacks 2026",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# In-memory state — populated at startup
# ---------------------------------------------------------------------------

_transactions: List[Dict[str, Any]] = []          # all 1000 scored rows
_tx_index: Dict[str, int] = {}                    # tx_id → list index
_reviews: Dict[str, Dict[str, Any]] = {}          # tx_id → review record
_audit_log: List[Dict[str, Any]] = []             # chronological decisions

# ---------------------------------------------------------------------------
# Startup — run profiler + detector, write flagged CSV
# ---------------------------------------------------------------------------

@app.on_event("startup")
async def startup_event():
    global _transactions, _tx_index

    print("\n[app] Running profiler…")
    run_profiler(str(TRANSACTIONS))

    print("[app] Scoring transactions…")
    _transactions = score_transactions(str(TRANSACTIONS))
    _tx_index     = {r["transaction_id"]: i for i, r in enumerate(_transactions)}

    _write_flagged_csv(_transactions, FLAGGED_CSV)
    flagged_count = sum(1 for r in _transactions if r["is_flagged"])
    print(f"[app] Done. {len(_transactions)} transactions, {flagged_count} flagged ({flagged_count/len(_transactions)*100:.1f}%).")
    print(f"[app] Flagged CSV written to {FLAGGED_CSV}")
    print("[app] API ready at http://localhost:8000\n")


# ---------------------------------------------------------------------------
# API: transactions
# ---------------------------------------------------------------------------

@app.get("/api/transactions")
def get_transactions(
    threshold:  Optional[int]   = Query(None, ge=0, le=100),
    min_score:  int             = Query(0,    ge=0, le=100),
    max_score:  int             = Query(100,  ge=0, le=100),
    card_id:    Optional[str]   = Query(None),
    risk_label: Optional[str]   = Query(None),
):
    """
    Return all transactions scored and sorted by fraud_score desc.
    Optional filters: threshold (override flag threshold), min_score, max_score,
    card_id, risk_label.
    """
    flag_thr = threshold if threshold is not None else T.DEFAULT_FLAG_THRESHOLD

    out = []
    for r in _transactions:
        if not (min_score <= r["fraud_score"] <= max_score):
            continue
        if card_id and r["card_id"] != card_id:
            continue
        if risk_label and r["risk_label"] != risk_label:
            continue
        rec = _enrich_with_review(r, flag_thr)
        out.append(rec)

    return out


@app.get("/api/transaction/{tx_id}")
def get_transaction(tx_id: str):
    """Return a single transaction with full detail."""
    idx = _tx_index.get(tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {tx_id} not found")
    r = _transactions[idx]
    return _enrich_with_review(r, T.DEFAULT_FLAG_THRESHOLD)


# ---------------------------------------------------------------------------
# API: stats
# ---------------------------------------------------------------------------

@app.get("/api/stats")
def get_stats():
    flagged   = sum(1 for r in _transactions if r["is_flagged"])
    reviewed  = len(_reviews)
    confirmed = sum(1 for v in _reviews.values() if v["action"] == "escalate")
    dismissed = sum(1 for v in _reviews.values() if v["action"] == "dismiss")
    approved  = sum(1 for v in _reviews.values() if v["action"] == "approve")
    remaining = flagged - reviewed
    return {
        "total":     len(_transactions),
        "flagged":   flagged,
        "reviewed":  reviewed,
        "confirmed": confirmed,
        "dismissed": dismissed,
        "approved":  approved,
        "escalated": confirmed,
        "remaining": max(0, remaining),
    }


# ---------------------------------------------------------------------------
# API: review
# ---------------------------------------------------------------------------

class ReviewRequest(BaseModel):
    tx_id:         str
    action:        str   # approve | dismiss | escalate
    reviewer_note: Optional[str] = None


@app.post("/api/review")
def post_review(req: ReviewRequest):
    if req.action not in {"approve", "dismiss", "escalate"}:
        raise HTTPException(status_code=400, detail="action must be approve|dismiss|escalate")

    idx = _tx_index.get(req.tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {req.tx_id} not found")

    tx = _transactions[idx]

    record = {
        "tx_id":         req.tx_id,
        "action":        req.action,
        "reviewer_note": req.reviewer_note,
        "timestamp":     datetime.now(timezone.utc).isoformat(),
        "fraud_score":   tx["fraud_score"],
        "risk_label":    tx["risk_label"],
        "reason_codes":  tx["reason_codes"],
        "human_readable_reasons": tx["human_readable_reasons"],
        "signal_breakdown": tx.get("signal_breakdown", []),
        "card_id":       tx["card_id"],
        "merchant_name": tx["merchant_name"],
        "amount":        tx["amount"],
    }
    _reviews[req.tx_id] = record
    _audit_log.append(record)

    resp = {"ok": True, "stats": get_stats()}

    if req.action == "dismiss":
        # Identify similar transactions sharing ≥2 reason codes
        tx_codes = set(tx["reason_codes"])
        similar = [
            r for r in _transactions
            if r["transaction_id"] != req.tx_id
            and len(set(r["reason_codes"]) & tx_codes) >= 2
            and r["transaction_id"] not in _reviews
        ]
        resp["suppressed_count"] = len(similar)

    return resp


# ---------------------------------------------------------------------------
# API: feedback loop
# ---------------------------------------------------------------------------

class FeedbackRequest(BaseModel):
    tx_id:  str
    action: str


@app.post("/api/feedback")
def post_feedback(req: FeedbackRequest):
    """
    On dismiss: find all transactions sharing ≥2 reason_codes with the
    dismissed transaction and decrement their score by 8 (in-memory).
    """
    idx = _tx_index.get(req.tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {req.tx_id} not found")

    if req.action != "dismiss":
        return {"ok": True, "adjusted": 0}

    tx       = _transactions[idx]
    tx_codes = set(tx["reason_codes"])
    adjusted = 0

    for r in _transactions:
        if r["transaction_id"] == req.tx_id:
            continue
        shared = set(r["reason_codes"]) & tx_codes
        if len(shared) >= 2:
            new_score = max(0, r["fraud_score"] - 8)
            r["fraud_score"] = new_score
            r["risk_label"]  = _risk_label(new_score)
            r["is_flagged"]  = new_score >= T.DEFAULT_FLAG_THRESHOLD
            adjusted += 1

    return {"ok": True, "adjusted": adjusted}


# ---------------------------------------------------------------------------
# API: audit log
# ---------------------------------------------------------------------------

@app.get("/api/audit")
def get_audit():
    return list(reversed(_audit_log))


# ---------------------------------------------------------------------------
# API: export flagged CSV
# ---------------------------------------------------------------------------

@app.get("/api/export")
def export_csv():
    """Stream transactions_flagged.csv as a file download."""
    flagged = [r for r in _transactions if r["is_flagged"]]

    output = io.StringIO()
    writer = csv.writer(output)

    headers = [
        "transaction_id", "timestamp", "card_id", "amount",
        "merchant_name", "merchant_category", "channel",
        "cardholder_country", "merchant_country", "device_id", "ip_address",
        "fraud_score", "risk_label", "is_flagged",
        "reason_codes", "human_readable_reasons",
    ]
    writer.writerow(headers)

    for r in sorted(flagged, key=lambda x: x["fraud_score"], reverse=True):
        writer.writerow([
            r.get("transaction_id", ""),
            r.get("timestamp", ""),
            r.get("card_id", ""),
            r.get("amount", ""),
            r.get("merchant_name", ""),
            r.get("merchant_category", ""),
            r.get("channel", ""),
            r.get("cardholder_country", ""),
            r.get("merchant_country", ""),
            r.get("device_id", ""),
            r.get("ip_address", ""),
            r.get("fraud_score", 0),
            r.get("risk_label", ""),
            r.get("is_flagged", False),
            "|".join(r.get("reason_codes", [])),
            "|".join(r.get("human_readable_reasons", [])[:3]),
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=transactions_flagged.csv"},
    )


# ---------------------------------------------------------------------------
# Serve React frontend
# ---------------------------------------------------------------------------

# Mount only if frontend/dist exists (built frontend)
if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _enrich_with_review(r: dict, flag_thr: int) -> dict:
    """Add review status to a transaction record."""
    rec = dict(r)
    review = _reviews.get(r["transaction_id"])
    rec["review_status"] = review["action"] if review else "pending"
    rec["reviewer_note"] = review["reviewer_note"] if review else None
    rec["is_flagged"]    = rec["fraud_score"] >= flag_thr
    # Sanitise NaN / None values for JSON
    for k, v in rec.items():
        if v != v:   # NaN check
            rec[k] = None
    return rec


def _risk_label(score: int) -> str:
    for label, (lo, hi) in T.RISK_LABEL_BANDS.items():
        if lo <= score <= hi:
            return label
    return "low"


def _write_flagged_csv(transactions: list, path: Path):
    """Write transactions_flagged.csv with original columns + scoring columns."""
    with open(path, "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow([
            "transaction_id", "timestamp", "card_id", "amount",
            "merchant_name", "merchant_category", "channel",
            "cardholder_country", "merchant_country", "device_id", "ip_address",
            "fraud_score", "risk_label", "is_flagged",
            "reason_codes", "human_readable_reasons",
        ])
        for r in transactions:
            writer.writerow([
                r.get("transaction_id", ""),
                r.get("timestamp", ""),
                r.get("card_id", ""),
                r.get("amount", ""),
                r.get("merchant_name", ""),
                r.get("merchant_category", ""),
                r.get("channel", ""),
                r.get("cardholder_country", ""),
                r.get("merchant_country", ""),
                r.get("device_id", "") or "",
                r.get("ip_address", "") or "",
                r.get("fraud_score", 0),
                r.get("risk_label", ""),
                str(r.get("is_flagged", False)).lower(),
                "|".join(r.get("reason_codes", [])),
                "|".join(r.get("human_readable_reasons", [])[:3]),
            ])


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        host="0.0.0.0",
        port=8000,
        reload=False,
        app_dir=str(Path(__file__).parent),
    )
