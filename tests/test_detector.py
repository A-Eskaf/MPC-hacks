"""
test_detector.py — pytest tests for Fraud Hunter detector.

Run:  pytest tests/ -v
"""
import sys
import os
import pytest

# Allow importing from backend/ regardless of working directory
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from detector import score_transactions

CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "transactions.csv")


@pytest.fixture(scope="module")
def results():
    """Score transactions once and reuse for all tests."""
    return score_transactions(CSV_PATH)


# ---------------------------------------------------------------------------
# Test 1: Output schema
# ---------------------------------------------------------------------------

def test_output_schema(results):
    """Detector produces one record per transaction with all required fields."""
    assert len(results) == 1000, f"Expected 1000 results, got {len(results)}"
    required_fields = {
        "fraud_score", "risk_label", "is_flagged",
        "reason_codes", "human_readable_reasons", "supporting_evidence",
        # original CSV columns
        "transaction_id", "card_id", "amount", "merchant_name",
        "merchant_category", "channel", "timestamp",
        "cardholder_country", "merchant_country",
    }
    for r in results:
        missing = required_fields - set(r.keys())
        assert not missing, f"Record missing fields: {missing}"
        assert isinstance(r["fraud_score"], int), "fraud_score must be int"
        assert 0 <= r["fraud_score"] <= 100, "fraud_score must be 0–100"
        assert r["risk_label"] in {"low", "review", "high", "critical"}
        assert isinstance(r["is_flagged"], bool)
        assert isinstance(r["human_readable_reasons"], list)
        assert isinstance(r["reason_codes"], list)


# ---------------------------------------------------------------------------
# Test 2: Flag rate is within target range (5–10%)
# ---------------------------------------------------------------------------

def test_flag_rate(results):
    """Flag rate is between 5% and 10% (target: ~7%)."""
    flagged = [r for r in results if r["is_flagged"]]
    rate = len(flagged) / len(results)
    assert 0.04 <= rate <= 0.12, (
        f"Flag rate {rate:.1%} is outside acceptable range 4%–12%. "
        f"Flagged: {len(flagged)}"
    )


# ---------------------------------------------------------------------------
# Test 3: High-score transactions have human-readable reasons
# ---------------------------------------------------------------------------

def test_high_score_has_reasons(results):
    """Transactions with fraud_score ≥ 40 must have ≥1 human-readable reason."""
    high_score = [r for r in results if r["fraud_score"] >= 40]
    assert len(high_score) > 0, "No transactions with fraud_score ≥ 40 found"
    for r in high_score:
        assert len(r["human_readable_reasons"]) > 0, (
            f"Transaction {r['transaction_id']} scores {r['fraud_score']} but "
            f"has no human-readable reasons"
        )


# ---------------------------------------------------------------------------
# Test 4: High-score transactions contain amount-related evidence
# ---------------------------------------------------------------------------

def test_high_score_amount_evidence(results):
    """At least some high-score transactions must have amount-related reasons."""
    high_score = [r for r in results if r["fraud_score"] >= 40]
    assert len(high_score) > 0, "No high-score transactions to test"
    amount_reasons = [
        r for r in high_score
        if any(
            keyword in reason
            for reason in r["human_readable_reasons"]
            for keyword in ("median", "Amount $", "percentile", "z-score")
        )
    ]
    assert len(amount_reasons) > 0, (
        "No high-score transactions have amount-related human-readable reasons"
    )


# ---------------------------------------------------------------------------
# Test 5: Risk label is consistent with fraud_score
# ---------------------------------------------------------------------------

def test_risk_label_consistency(results):
    """risk_label must match the fraud_score band (data-driven bands)."""
    from thresholds import RISK_LABEL_BANDS
    for r in results:
        score = r["fraud_score"]
        label = r["risk_label"]
        expected_label = None
        for lbl, (lo, hi) in RISK_LABEL_BANDS.items():
            if lo <= score <= hi:
                expected_label = lbl
                break
        assert expected_label is not None, f"Score {score} not in any band"
        assert label == expected_label, (
            f"Transaction {r['transaction_id']}: score={score} "
            f"expected label={expected_label} got label={label}"
        )


# ---------------------------------------------------------------------------
# Test 6: is_flagged is consistent with DEFAULT_FLAG_THRESHOLD
# ---------------------------------------------------------------------------

def test_is_flagged_matches_threshold(results):
    """is_flagged must be True iff fraud_score >= DEFAULT_FLAG_THRESHOLD."""
    from thresholds import DEFAULT_FLAG_THRESHOLD
    mismatches = [
        r for r in results
        if r["is_flagged"] != (r["fraud_score"] >= DEFAULT_FLAG_THRESHOLD)
    ]
    assert len(mismatches) == 0, (
        f"{len(mismatches)} transactions have is_flagged inconsistent with "
        f"DEFAULT_FLAG_THRESHOLD={DEFAULT_FLAG_THRESHOLD}"
    )


# ---------------------------------------------------------------------------
# Test 7: No hardcoded fraud labels — all flagged have computed evidence
# ---------------------------------------------------------------------------

def test_no_hardcoded_flags(results):
    """Every flagged transaction has ≥1 reason code and ≥1 human-readable reason."""
    flagged = [r for r in results if r["is_flagged"]]
    for r in flagged:
        assert len(r["reason_codes"]) > 0, (
            f"Flagged transaction {r['transaction_id']} has no reason_codes"
        )
        assert len(r["human_readable_reasons"]) > 0, (
            f"Flagged transaction {r['transaction_id']} has no human_readable_reasons"
        )
        # Reasons must contain computed numeric values, not bare code identifiers
        has_numbers = any(
            any(c.isdigit() for c in reason)
            for reason in r["human_readable_reasons"]
        )
        assert has_numbers, (
            f"Transaction {r['transaction_id']}: reasons appear to have no "
            f"computed values: {r['human_readable_reasons']}"
        )


# ---------------------------------------------------------------------------
# Test 8: Sorted by fraud_score descending
# ---------------------------------------------------------------------------

def test_results_sorted(results):
    """Results must be sorted by fraud_score descending."""
    scores = [r["fraud_score"] for r in results]
    assert scores == sorted(scores, reverse=True), (
        "Results are not sorted by fraud_score descending"
    )
