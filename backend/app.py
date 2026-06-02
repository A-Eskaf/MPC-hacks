"""Fraud Hunter FastAPI backend."""

from __future__ import annotations

import csv
import io
import math
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

sys.path.insert(0, os.path.dirname(__file__))

from profiler import run_profiler
from detector import score_transactions
from ip_enrichment import enrich_ips, build_card_ip_profile
import thresholds as T

BASE_DIR = Path(__file__).parent.parent
TRANSACTIONS = BASE_DIR / "transactions.csv"
FLAGGED_CSV = BASE_DIR / "transactions_flagged.csv"
STATIC_DIR = BASE_DIR / "frontend" / "dist"

app = FastAPI(
    title="Fraud Hunter API",
    description="Algorithmic fraud detection and analyst review dashboard",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_transactions: list[dict[str, Any]] = []
_tx_index: dict[str, int] = {}
_reviews: dict[str, dict[str, Any]] = {}
_audit_log: list[dict[str, Any]] = []
_base_cutoff: int = int(T.THRESHOLDS.get("flag_floor", 35))
_ip_data: dict[str, dict[str, Any]] = {}
_card_ip_profiles: dict[str, dict[str, Any]] = {}


def _log_missingness_violations(df: pd.DataFrame) -> None:
    online = df["channel"] == "online"
    violations = {
        "online_missing_device": df[online & df["device_id"].isna()],
        "online_missing_ip": df[online & df["ip_address"].isna()],
        "offline_has_device": df[~online & df["device_id"].notna()],
        "offline_has_ip": df[~online & df["ip_address"].notna()],
    }
    for label, rows in violations.items():
        if len(rows):
            print(
                f"[warning] Data quality: {label} — {len(rows)} rows. "
                "Device/IP signals disabled for affected rows."
            )


@app.on_event("startup")
async def startup_event() -> None:
    global _transactions, _tx_index, _base_cutoff, _ip_data, _card_ip_profiles

    print("\n[app] Running profiler...")
    profile = run_profiler(str(TRANSACTIONS), verbose=True)

    print("[app] Applying profile-driven calibration...")
    T.calibrate_and_apply(profile)

    raw_df = pd.read_csv(TRANSACTIONS)
    raw_df["device_id"] = raw_df["device_id"].replace("", pd.NA)
    raw_df["ip_address"] = raw_df["ip_address"].replace("", pd.NA)
    _log_missingness_violations(raw_df)

    print("[app] Scoring transactions...")
    _transactions = score_transactions(str(TRANSACTIONS))
    _tx_index = {r["transaction_id"]: i for i, r in enumerate(_transactions)}

    if _transactions:
        _base_cutoff = int(_transactions[0].get("flag_cutoff", int(T.THRESHOLDS.get("flag_floor", 35))))

    # IP intelligence enrichment (context layer, does NOT affect scores)
    all_ips = [str(r.get("ip_address", "")) for r in _transactions if r.get("ip_address")]
    print("[app] Enriching IP intelligence...")
    _ip_data = enrich_ips(all_ips)
    _card_ip_profiles = build_card_ip_profile(_transactions, _ip_data)

    # Attach IP context to each transaction (read-only context for reviewers)
    for r in _transactions:
        ip = r.get("ip_address")
        if ip and str(ip) in _ip_data:
            ip_info = _ip_data[str(ip)]
            r["ip_context"] = ip_info
            # Check if IP country mismatches cardholder country
            ip_country = ip_info.get("countryCode", "")
            card_country = r.get("cardholder_country", "")
            r["ip_context"]["geo_mismatch"] = bool(
                ip_country and card_country and ip_country != card_country
            )
        else:
            r["ip_context"] = None

        # Attach card-level IP profile
        card_id = str(r.get("card_id", ""))
        r["card_ip_profile"] = _card_ip_profiles.get(card_id)

    _write_flagged_csv(_transactions, FLAGGED_CSV, _base_cutoff)
    flagged_count = sum(1 for r in _transactions if r["fraud_score"] >= _base_cutoff)
    print(f"[app] Done. total={len(_transactions)} flagged={flagged_count} cutoff={_base_cutoff}")
    print(f"[app] Wrote {FLAGGED_CSV}")
    print("[app] API ready at http://localhost:8000\n")


def _risk_label(score: int) -> str:
    for label, (lo, hi) in T.RISK_LABEL_BANDS.items():
        if lo <= score <= hi:
            return label
    return "low"


def _record_with_review(r: dict[str, Any], cutoff: int) -> dict[str, Any]:
    rec = dict(r)
    tx_id = rec["transaction_id"]
    review = _reviews.get(tx_id)

    rec["base_is_flagged"] = bool(rec.get("is_flagged", False))
    rec["is_flagged"] = bool(rec["fraud_score"] >= cutoff)
    rec["risk_label"] = _risk_label(int(rec["fraud_score"]))
    rec["flag_cutoff"] = int(cutoff)

    rec["review_status"] = review["action"] if review else "pending"
    rec["reviewer_note"] = review.get("reviewer_note") if review else None

    return _sanitize_json(rec)


def _sanitize_json(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _sanitize_json(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize_json(v) for v in value]
    if isinstance(value, float):
        if pd.isna(value) or not math.isfinite(value):
            return None
    return value


def _matches_search(rec: dict[str, Any], q: str) -> bool:
    ql = q.lower().strip()
    if not ql:
        return True

    haystack = " ".join(
        [
            str(rec.get("transaction_id", "")),
            str(rec.get("merchant_name", "")),
            str(rec.get("card_id", "")),
            str(rec.get("device_id", "")),
            str(rec.get("ip_address", "")),
            str(rec.get("channel", "")),
            str(rec.get("merchant_category", "")),
            " ".join(rec.get("reason_codes", [])),
            " ".join(rec.get("human_readable_reasons", [])),
        ]
    ).lower()
    return ql in haystack


def _sort_records(records: list[dict[str, Any]], sort_mode: str) -> list[dict[str, Any]]:
    if sort_mode == "score_asc":
        return sorted(records, key=lambda r: r["fraud_score"])
    if sort_mode == "amount_desc":
        return sorted(records, key=lambda r: float(r.get("amount", 0.0)), reverse=True)
    if sort_mode == "ts_asc":
        return sorted(records, key=lambda r: str(r.get("timestamp", "")))
    if sort_mode == "ts_desc":
        return sorted(records, key=lambda r: str(r.get("timestamp", "")), reverse=True)
    return sorted(records, key=lambda r: r["fraud_score"], reverse=True)


@app.get("/api/transactions")
def get_transactions(
    q: str | None = Query(None),
    risk_label: str | None = Query(None),
    channel: str | None = Query(None),
    is_flagged: bool = Query(True),
    min_score: int = Query(0, ge=0, le=100),
    max_score: int = Query(100, ge=0, le=100),
    card_id: str | None = Query(None),
    sort: str = Query("score_desc"),
    cutoff: int | None = Query(None, ge=0, le=100),
):
    use_cutoff = int(cutoff) if cutoff is not None else int(_base_cutoff)

    risk_set = None
    if risk_label:
        risk_set = {x.strip().lower() for x in risk_label.split(",") if x.strip()}

    out: list[dict[str, Any]] = []

    for r in _transactions:
        rec = _record_with_review(r, use_cutoff)

        if not (min_score <= rec["fraud_score"] <= max_score):
            continue
        if card_id and rec["card_id"] != card_id:
            continue
        if channel and rec.get("channel") != channel:
            continue
        if risk_set and rec.get("risk_label") not in risk_set:
            continue
        if is_flagged and not rec.get("is_flagged", False):
            continue
        if q and not _matches_search(rec, q):
            continue

        out.append(rec)

    return _sort_records(out, sort)


@app.get("/api/transaction/{tx_id}")
def get_transaction(tx_id: str, cutoff: int | None = Query(None, ge=0, le=100)):
    idx = _tx_index.get(tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {tx_id} not found")
    use_cutoff = int(cutoff) if cutoff is not None else int(_base_cutoff)
    return _record_with_review(_transactions[idx], use_cutoff)


@app.get("/api/stats")
def get_stats(cutoff: int | None = Query(None, ge=0, le=100)):
    use_cutoff = int(cutoff) if cutoff is not None else int(_base_cutoff)
    flagged = sum(1 for r in _transactions if r["fraud_score"] >= use_cutoff)
    reviewed = len(_reviews)
    approved = sum(1 for v in _reviews.values() if v["action"] == "approve")
    dismissed = sum(1 for v in _reviews.values() if v["action"] == "dismiss")
    escalated = sum(1 for v in _reviews.values() if v["action"] == "escalate")
    return {
        "total": len(_transactions),
        "flagged": flagged,
        "reviewed": reviewed,
        "approved": approved,
        "dismissed": dismissed,
        "confirmed": escalated,
        "escalated": escalated,
        "remaining": max(0, flagged - reviewed),
        "base_cutoff": int(_base_cutoff),
        "active_cutoff": int(use_cutoff),
    }


class ReviewRequest(BaseModel):
    tx_id: str
    action: str
    reviewer_note: str | None = None


@app.post("/api/review")
def post_review(req: ReviewRequest):
    if req.action not in {"approve", "dismiss", "escalate"}:
        raise HTTPException(status_code=400, detail="action must be approve|dismiss|escalate")

    idx = _tx_index.get(req.tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {req.tx_id} not found")

    tx = _transactions[idx]
    review = {
        "tx_id": req.tx_id,
        "action": req.action,
        "reviewer_note": req.reviewer_note,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "card_id": tx["card_id"],
        "amount": tx["amount"],
        "merchant_name": tx["merchant_name"],
        "fraud_score": tx["fraud_score"],
        "risk_label": tx["risk_label"],
        "reason_codes": tx["reason_codes"],
        "human_readable_reasons": tx["human_readable_reasons"],
        "signal_breakdown": tx.get("signal_breakdown", []),
        "feedback_affected_count": 0,
        "feedback_affected_tx_ids": [],
        "feedback_shared_reason_codes": [],
    }

    _reviews[req.tx_id] = review
    _audit_log.append(review)
    return {"ok": True, "review": review, "stats": get_stats(cutoff=None)}


class FeedbackRequest(BaseModel):
    tx_id: str
    action: str


@app.post("/api/feedback")
def post_feedback(req: FeedbackRequest):
    idx = _tx_index.get(req.tx_id)
    if idx is None:
        raise HTTPException(status_code=404, detail=f"Transaction {req.tx_id} not found")

    if req.action not in {"dismiss", "escalate"}:
        return {"ok": True, "affected_count": 0, "affected_tx_ids": [], "shared_reason_codes": []}

    pivot = _transactions[idx]
    pivot_codes = set(pivot.get("reason_codes", []))

    affected: list[str] = []
    shared_codes_union: set[str] = set()

    for r in _transactions:
        if r["transaction_id"] == req.tx_id:
            continue
        shared = sorted(set(r.get("reason_codes", [])) & pivot_codes)
        if len(shared) >= 2 and r.get("is_flagged", False):
            affected.append(r["transaction_id"])
            shared_codes_union.update(shared)

    # Attach feedback impact to latest audit entry for the tx/action.
    for entry in reversed(_audit_log):
        if entry["tx_id"] == req.tx_id and entry["action"] == req.action:
            entry["feedback_affected_count"] = len(affected)
            entry["feedback_affected_tx_ids"] = affected
            entry["feedback_shared_reason_codes"] = sorted(shared_codes_union)
            break

    return {
        "ok": True,
        "affected_count": len(affected),
        "affected_tx_ids": affected,
        "shared_reason_codes": sorted(shared_codes_union),
    }


@app.post("/api/review/undo")
def undo_last_review():
    if not _audit_log:
        return {"ok": True, "undone": None}

    last = _audit_log.pop()
    _reviews.pop(last["tx_id"], None)
    return {"ok": True, "undone": last}


@app.get("/api/audit")
def get_audit():
    return list(reversed(_audit_log))


@app.get("/api/audit/export")
def export_audit_csv():
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "decision_timestamp",
        "tx_id",
        "action",
        "card_id",
        "amount",
        "merchant_name",
        "fraud_score",
        "reason_codes",
        "feedback_affected_count",
    ])

    for e in _audit_log:
        writer.writerow([
            e.get("timestamp", ""),
            e.get("tx_id", ""),
            e.get("action", ""),
            e.get("card_id", ""),
            e.get("amount", ""),
            e.get("merchant_name", ""),
            e.get("fraud_score", ""),
            "|".join(e.get("reason_codes", [])),
            e.get("feedback_affected_count", 0),
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=audit_log.csv"},
    )


@app.get("/api/export")
def export_flagged_csv(cutoff: int | None = Query(None, ge=0, le=100)):
    use_cutoff = int(cutoff) if cutoff is not None else int(_base_cutoff)
    flagged = [r for r in _transactions if r["fraud_score"] >= use_cutoff]

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "transaction_id",
        "timestamp",
        "card_id",
        "amount",
        "merchant_name",
        "merchant_category",
        "channel",
        "cardholder_country",
        "merchant_country",
        "device_id",
        "ip_address",
        "fraud_score",
        "risk_label",
        "is_flagged",
        "reason_codes",
        "human_readable_reasons",
    ])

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
            r.get("device_id", "") or "",
            r.get("ip_address", "") or "",
            r.get("fraud_score", 0),
            _risk_label(int(r.get("fraud_score", 0))),
            str(r.get("fraud_score", 0) >= use_cutoff).lower(),
            "|".join(r.get("reason_codes", [])),
            "|".join(r.get("human_readable_reasons", [])),
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=transactions_flagged.csv"},
    )


def _write_flagged_csv(rows: list[dict[str, Any]], path: Path, cutoff: int) -> None:
    with open(path, "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow([
            "transaction_id",
            "timestamp",
            "card_id",
            "amount",
            "merchant_name",
            "merchant_category",
            "channel",
            "cardholder_country",
            "merchant_country",
            "device_id",
            "ip_address",
            "fraud_score",
            "risk_label",
            "is_flagged",
            "reason_codes",
            "human_readable_reasons",
        ])
        for r in rows:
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
                _risk_label(int(r.get("fraud_score", 0))),
                str(r.get("fraud_score", 0) >= cutoff).lower(),
                "|".join(r.get("reason_codes", [])),
                "|".join(r.get("human_readable_reasons", [])),
            ])


if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        host="0.0.0.0",
        port=8000,
        reload=False,
        app_dir=str(Path(__file__).parent),
    )
