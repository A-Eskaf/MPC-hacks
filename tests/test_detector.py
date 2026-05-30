"""Detector tests for Fraud Hunter."""

# pyright: reportMissingImports=false

from __future__ import annotations

import csv
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
from detector import score_transactions


CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "transactions.csv")


@pytest.fixture(scope="module")
def results():
    return score_transactions(CSV_PATH)


def test_output_schema(results):
    """Every row has expected fields and valid core types."""
    assert len(results) == 1000
    required = {
        "transaction_id",
        "card_id",
        "amount",
        "timestamp",
        "merchant_name",
        "merchant_category",
        "channel",
        "cardholder_country",
        "merchant_country",
        "fraud_score",
        "risk_label",
        "is_flagged",
        "flag_cutoff",
        "reason_codes",
        "human_readable_reasons",
        "supporting_evidence",
        "signal_breakdown",
    }

    for r in results:
        missing = required - set(r.keys())
        assert not missing, f"Missing fields: {missing}"
        assert isinstance(r["fraud_score"], int)
        assert 0 <= r["fraud_score"] <= 100
        assert isinstance(r["is_flagged"], bool)
        assert isinstance(r["flag_cutoff"], int)
        assert isinstance(r["reason_codes"], list)
        assert isinstance(r["human_readable_reasons"], list)


def test_high_score_has_numeric_amount_reason(results):
    """At least one high-score transaction must explain amount-vs-median numerically."""
    high_score = [r for r in results if r["fraud_score"] >= 45]
    assert len(high_score) > 0, "No high-score transactions found"

    amount_reasons = [
        reason
        for r in high_score
        for reason in r["human_readable_reasons"]
        if "median" in reason.lower() and "x" in reason.lower()
    ]
    assert len(amount_reasons) > 0, "Expected at least one high-score numeric amount-vs-median reason"


def test_dynamic_flag_cutoff_consistency(results):
    """Flagging must follow row-level dynamic cutoff."""
    mismatches = [
        r["transaction_id"]
        for r in results
        if r["is_flagged"] != (r["fraud_score"] >= r["flag_cutoff"])
    ]
    assert not mismatches, f"Found mismatched is_flagged rows: {mismatches[:5]}"


def test_context_after_not_used_in_scoring(tmp_path):
    """Adding future transactions must not change score of current transaction."""
    base_rows = [
        {
            "transaction_id": "tx_1",
            "timestamp": "2026-05-01T10:00:00",
            "card_id": "card_001",
            "amount": 100.0,
            "merchant_name": "Store A",
            "merchant_category": "grocery",
            "channel": "in_person",
            "cardholder_country": "CA",
            "merchant_country": "CA",
            "device_id": "",
            "ip_address": "",
        },
        {
            "transaction_id": "tx_2",
            "timestamp": "2026-05-01T10:10:00",
            "card_id": "card_002",
            "amount": 120.0,
            "merchant_name": "Store B",
            "merchant_category": "grocery",
            "channel": "in_person",
            "cardholder_country": "CA",
            "merchant_country": "CA",
            "device_id": "",
            "ip_address": "",
        },
    ]

    future_row = {
        "transaction_id": "tx_3_future",
        "timestamp": "2026-05-01T12:00:00",
        "card_id": "card_001",
        "amount": 1900.0,
        "merchant_name": "Luxury Hub",
        "merchant_category": "electronics",
        "channel": "online",
        "cardholder_country": "CA",
        "merchant_country": "US",
        "device_id": "dev_x",
        "ip_address": "1.2.3.4",
    }

    fields = list(base_rows[0].keys())
    p1 = tmp_path / "base.csv"
    p2 = tmp_path / "future.csv"

    with open(p1, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for row in base_rows:
            w.writerow(row)

    with open(p2, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for row in [*base_rows, future_row]:
            w.writerow(row)

    res_base = {r["transaction_id"]: r for r in score_transactions(str(p1))}
    res_future = {r["transaction_id"]: r for r in score_transactions(str(p2))}

    assert res_base["tx_1"]["fraud_score"] == res_future["tx_1"]["fraud_score"], (
        "Score changed due to future transaction leakage"
    )


def test_results_sorted_desc(results):
    """Detector output must be sorted by fraud_score descending."""
    scores = [r["fraud_score"] for r in results]
    assert scores == sorted(scores, reverse=True)
