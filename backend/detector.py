"""Core fraud scoring logic for Fraud Hunter.

The detector is intentionally quota-free:
- It does not use any expected fraud rate.
- It computes a natural cutoff from the score distribution (elbow/inflection)
  with a hard floor.
"""

from __future__ import annotations

import os
import re
import sys
from typing import Any

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
import thresholds as T


def reason(template: str, **values) -> str:
    """Format a reason string and fail fast if placeholders are unfilled."""
    result = template.format(**values)
    if "{" in result or "}" in result:
        raise ValueError(f"Unfilled placeholder in reason: {result}")
    return result


def compute_flag_cutoff(scores: list[float], floor: float = 35.0) -> float:
    """Find natural score separation using max second derivative.

    Uses only the score distribution and a hard floor.
    """
    arr = np.sort(np.array(scores, dtype=float))[::-1]
    if len(arr) < 10:
        return float(floor)

    smooth = pd.Series(arr).rolling(window=5, center=True, min_periods=1).mean().to_numpy()
    d1 = np.gradient(smooth)
    d2 = np.gradient(d1)

    idx = int(np.argmax(np.abs(d2)))
    elbow = float(smooth[idx])

    if np.std(arr) < 1.5:
        return float(floor)
    return float(max(floor, elbow))


def aggregate_score(family_scores: dict[str, tuple[int, list[str], list[str]]], thresholds: dict) -> tuple[int, list[str], list[str], list[dict[str, Any]]]:
    """Aggregate family scores with per-family caps to avoid double-counting."""
    total = 0
    reason_codes: list[str] = []
    reasons: list[str] = []
    breakdown: list[dict[str, Any]] = []

    for family, (raw, family_codes, family_reasons) in family_scores.items():
        cap_key = f"cap_{family}_family"
        cap = int(thresholds.get(cap_key, raw))
        capped = min(int(raw), cap)
        total += capped
        reason_codes.extend(family_codes)
        reasons.extend(family_reasons)
        if capped > 0:
            breakdown.append({"family": family.upper(), "score": capped, "raw": int(raw), "cap": cap})

    return min(100, total), reason_codes, reasons, breakdown


def score_transactions(csv_path: str, flag_threshold: int | None = None) -> list[dict]:
    """Score transactions and return enriched rows sorted by score desc."""
    df = _load_and_parse(csv_path)
    thresholds = dict(T.THRESHOLDS)

    global_median = float(df["amount"].median()) if len(df) else 0.0
    global_mad = float(_mad(df["amount"])) if len(df) else 1.0

    structural = _build_structural_maps(df)
    category_stats = _build_category_stats(df, thresholds)

    # Histories for strict past-only scoring.
    card_history: dict[str, list[dict]] = {}
    merchant_history: dict[str, list[dict]] = {}
    timeline_history: list[dict] = []
    card_prior_scores: dict[str, list[int]] = {}  # track prior scores per card

    scored_rows: list[dict] = []

    for _, row in df.iterrows():
        rec = row.to_dict()
        tx_id = str(rec["transaction_id"])
        ts = rec["timestamp"]
        card_id = str(rec["card_id"])
        merchant = str(rec["merchant_name"])
        category = str(rec["merchant_category"])
        channel = str(rec["channel"])
        amount = float(rec["amount"])
        merchant_country = rec.get("merchant_country")
        card_country = rec.get("cardholder_country")
        device_id = rec.get("device_id")
        ip_address = rec.get("ip_address")

        prior_card = card_history.get(card_id, [])
        prior_merchant = merchant_history.get(merchant, [])

        fam_amount = _family_amount(
            amount=amount,
            category=category,
            prior_card=prior_card,
            category_stats=category_stats,
            thresholds=thresholds,
            global_median=global_median,
            global_mad=global_mad,
        )

        fam_device_ip = _family_device_ip(
            tx=rec,
            structural=structural,
            thresholds=thresholds,
        )

        fam_velocity = _family_velocity(
            ts=ts,
            prior_card=prior_card,
            thresholds=thresholds,
        )

        fam_geo = _family_geo(
            merchant_country=merchant_country,
            card_country=card_country,
            prior_card=prior_card,
            thresholds=thresholds,
        )

        fam_merchant = _family_merchant_burst(
            ts=ts,
            card_id=card_id,
            merchant=merchant,
            prior_merchant=prior_merchant,
            thresholds=thresholds,
        )

        fam_sequence = _family_sequence(
            tx=rec,
            prior_card=prior_card,
            prior_timeline=timeline_history,
            geo_codes=fam_geo[1],
            velocity_evidence=fam_velocity[3],
            thresholds=thresholds,
            card_prior_scores=card_prior_scores.get(card_id, []),
        )

        family_scores = {
            "amount": (fam_amount[0], fam_amount[1], fam_amount[2]),
            "device_ip": (fam_device_ip[0], fam_device_ip[1], fam_device_ip[2]),
            "velocity": (fam_velocity[0], fam_velocity[1], fam_velocity[2]),
            "geo": (fam_geo[0], fam_geo[1], fam_geo[2]),
            "merchant": (fam_merchant[0], fam_merchant[1], fam_merchant[2]),
            "sequence": (fam_sequence[0], fam_sequence[1], fam_sequence[2]),
        }

        fraud_score, reason_codes, human_reasons, breakdown = aggregate_score(family_scores, thresholds)

        evidence: dict[str, Any] = {}
        for fam in (fam_amount, fam_device_ip, fam_velocity, fam_geo, fam_merchant, fam_sequence):
            evidence.update(fam[3])

        out = dict(rec)
        out["fraud_score"] = int(fraud_score)
        out["reason_codes"] = reason_codes
        out["human_readable_reasons"] = human_reasons
        out["supporting_evidence"] = evidence
        out["signal_breakdown"] = breakdown
        out["risk_label"] = _risk_label(int(fraud_score))
        out["timestamp"] = ts.isoformat() if hasattr(ts, "isoformat") else str(ts)
        out["_ts"] = ts

        scored_rows.append(out)

        # Update histories strictly after scoring current transaction.
        card_history.setdefault(card_id, []).append(rec)
        merchant_history.setdefault(merchant, []).append(rec)
        timeline_history.append(rec)
        card_prior_scores.setdefault(card_id, []).append(int(fraud_score))

    scores = [r["fraud_score"] for r in scored_rows]
    floor = float(thresholds.get("flag_floor", 35))
    cutoff = float(flag_threshold) if flag_threshold is not None else compute_flag_cutoff(scores, floor=floor)

    for r in scored_rows:
        r["flag_cutoff"] = int(round(cutoff))
        r["is_flagged"] = bool(r["fraud_score"] >= cutoff)

    _attach_context_views(scored_rows)

    for r in scored_rows:
        r.pop("_ts", None)

    return sorted(scored_rows, key=lambda x: x["fraud_score"], reverse=True)


def _load_and_parse(csv_path: str) -> pd.DataFrame:
    df = pd.read_csv(csv_path, parse_dates=["timestamp"])
    df["amount"] = pd.to_numeric(df["amount"], errors="coerce").fillna(0.0)
    for col in ["device_id", "ip_address"]:
        df[col] = df[col].replace("", np.nan)
    df = df.sort_values("timestamp").reset_index(drop=True)

    online = df["channel"] == "online"
    # Disable device/IP scoring for rows that violate channel-specific missingness.
    df["allow_device_signal"] = ~((online & df["device_id"].isna()) | (~online & df["device_id"].notna()))
    df["allow_ip_signal"] = ~((online & df["ip_address"].isna()) | (~online & df["ip_address"].notna()))
    return df


def _build_structural_maps(df: pd.DataFrame) -> dict[str, Any]:
    online = df[df["channel"] == "online"].copy()
    online = online[online["allow_device_signal"] | online["allow_ip_signal"]]

    device_cards: dict[str, set[str]] = {}
    ip_cards: dict[str, set[str]] = {}
    ip_devices: dict[str, set[str]] = {}

    for _, row in online.iterrows():
        card = str(row["card_id"])
        dev = row.get("device_id")
        ip = row.get("ip_address")

        if pd.notna(dev):
            dev = str(dev)
            device_cards.setdefault(dev, set()).add(card)
        if pd.notna(ip):
            ip = str(ip)
            ip_cards.setdefault(ip, set()).add(card)
            if pd.notna(dev):
                ip_devices.setdefault(ip, set()).add(str(dev))

    return {
        "device_cards": device_cards,
        "ip_cards": ip_cards,
        "ip_devices": ip_devices,
    }


def _build_category_stats(df: pd.DataFrame, thresholds: dict[str, Any]) -> dict[str, dict[str, float]]:
    p_high = float(thresholds.get("category_amount_high_pct", 0.92))
    out: dict[str, dict[str, float]] = {}
    for cat, grp in df.groupby("merchant_category"):
        amounts = grp["amount"].dropna()
        if len(amounts) == 0:
            out[str(cat)] = {"median": 0.0, "p90": 0.0, "p_high": 0.0}
            continue
        out[str(cat)] = {
            "median": float(amounts.median()),
            "p90": float(amounts.quantile(0.90)),
            "p_high": float(amounts.quantile(p_high)),
        }
    return out


def _family_amount(
    amount: float,
    category: str,
    prior_card: list[dict],
    category_stats: dict[str, dict[str, float]],
    thresholds: dict[str, Any],
    global_median: float,
    global_mad: float,
) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []
    evidence: dict[str, Any] = {}

    min_hist = int(thresholds.get("card_min_history", 3))
    prior_amounts = [float(r["amount"]) for r in prior_card]

    if len(prior_amounts) >= min_hist:
        med = float(np.median(prior_amounts))
        mad = float(_mad(pd.Series(prior_amounts)))
        baseline_name = "card"
    else:
        med = global_median
        mad = global_mad
        baseline_name = "global"

    mad = max(0.01, mad)
    robust_z = abs(amount - med) / (1.4826 * mad)
    multiple = amount / med if med > 0 else 0.0

    evidence["card_median_amount"] = round(med, 2)
    evidence["card_amount_robust_z"] = round(float(robust_z), 2)
    evidence["card_amount_multiple"] = round(float(multiple), 2)

    if robust_z >= float(thresholds.get("card_amount_zscore_high", 3.5)):
        score += int(thresholds.get("score_amount_high", 22))
        codes.append("AMOUNT_ANOMALY_HIGH")
        reasons.append(
            reason(
                "Amount ${amount:.2f} is {multiple:.1f}x the {baseline} median (${median:.2f}); robust z={z:.2f}.",
                amount=amount,
                multiple=multiple,
                baseline=baseline_name,
                median=med,
                z=robust_z,
            )
        )
    elif robust_z >= float(thresholds.get("card_amount_zscore_suspicious", 2.5)):
        score += int(thresholds.get("score_amount_suspicious", 12))
        codes.append("AMOUNT_ANOMALY")
        reasons.append(
            reason(
                "Amount ${amount:.2f} is {multiple:.1f}x the {baseline} median (${median:.2f}); robust z={z:.2f}.",
                amount=amount,
                multiple=multiple,
                baseline=baseline_name,
                median=med,
                z=robust_z,
            )
        )

    cstats = category_stats.get(category, {})
    p_high = float(cstats.get("p_high", 0.0))
    evidence["category_median_amount"] = round(float(cstats.get("median", 0.0)), 2)
    evidence["category_p_high_amount"] = round(p_high, 2)

    if p_high > 0 and amount >= p_high:
        score += int(thresholds.get("score_amount_cat_high", 6))
        codes.append("AMOUNT_ABOVE_CATEGORY_HIGH")
        reasons.append(
            reason(
                "Amount ${amount:.2f} exceeds category high threshold ${threshold:.2f} for {category}.",
                amount=amount,
                threshold=p_high,
                category=category,
            )
        )

    return score, codes, reasons, evidence


def _family_device_ip(
    tx: dict[str, Any],
    structural: dict[str, Any],
    thresholds: dict[str, Any],
) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []
    evidence: dict[str, Any] = {}

    if tx.get("channel") != "online":
        return score, codes, reasons, evidence

    device = tx.get("device_id")
    ip = tx.get("ip_address")

    if not bool(tx.get("allow_device_signal", True)):
        evidence["device_signal_disabled"] = True
    if not bool(tx.get("allow_ip_signal", True)):
        evidence["ip_signal_disabled"] = True

    device_cards = structural["device_cards"]
    ip_cards = structural["ip_cards"]
    ip_devices = structural["ip_devices"]

    if pd.notna(device) and bool(tx.get("allow_device_signal", True)):
        device = str(device)
        n_cards = len(device_cards.get(device, set()))
        evidence["device_card_count"] = n_cards
        if n_cards >= int(thresholds.get("device_high_cards", 5)):
            score += int(thresholds.get("score_device_high", 18))
            codes.append("DEVICE_REUSE_HIGH")
            reasons.append(
                reason(
                    "Device {device} is linked to {cards:d} unique cards (high threshold {threshold:d}).",
                    device=device,
                    cards=n_cards,
                    threshold=int(thresholds.get("device_high_cards", 5)),
                )
            )
        elif n_cards >= int(thresholds.get("device_suspicious_cards", 3)):
            score += int(thresholds.get("score_device_suspicious", 10))
            codes.append("DEVICE_REUSE")
            reasons.append(
                reason(
                    "Device {device} is linked to {cards:d} unique cards (suspicious threshold {threshold:d}).",
                    device=device,
                    cards=n_cards,
                    threshold=int(thresholds.get("device_suspicious_cards", 3)),
                )
            )

    if pd.notna(ip) and bool(tx.get("allow_ip_signal", True)):
        ip = str(ip)
        n_cards = len(ip_cards.get(ip, set()))
        n_devices = len(ip_devices.get(ip, set()))
        evidence["ip_card_count"] = n_cards
        evidence["ip_unique_devices"] = n_devices

        high_ip = (
            n_cards >= int(thresholds.get("ip_high_cards", 5))
            and n_devices <= int(thresholds.get("ip_low_device_ratio", 2))
        )
        if high_ip:
            score += int(thresholds.get("score_ip_high", 12))
            codes.append("IP_REUSE_HIGH_LOW_DEVICE_DIVERSITY")
            reasons.append(
                reason(
                    "IP {ip} is linked to {cards:d} cards and only {devices:d} devices.",
                    ip=ip,
                    cards=n_cards,
                    devices=n_devices,
                )
            )
        elif n_cards >= int(thresholds.get("ip_suspicious_cards", 3)):
            score += int(thresholds.get("score_ip_suspicious", 6))
            codes.append("IP_REUSE")
            reasons.append(
                reason(
                    "IP {ip} is linked to {cards:d} cards across {devices:d} devices.",
                    ip=ip,
                    cards=n_cards,
                    devices=n_devices,
                )
            )

    return score, codes, reasons, evidence


def _family_velocity(ts, prior_card: list[dict], thresholds: dict[str, Any]) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []

    cutoff = ts - pd.Timedelta(hours=1)
    count_1h = sum(1 for r in prior_card if r["timestamp"] >= cutoff)

    evidence = {"card_txn_count_1h": int(count_1h)}

    if count_1h >= int(thresholds.get("card_velocity_1h_high", 5)):
        score += int(thresholds.get("score_velocity_high", 20))
        codes.append("CARD_VELOCITY_HIGH")
        reasons.append(
            reason(
                "Card made {count:d} transactions in 1h (high threshold {threshold:d}).",
                count=int(count_1h),
                threshold=int(thresholds.get("card_velocity_1h_high", 5)),
            )
        )
    elif count_1h >= int(thresholds.get("card_velocity_1h_suspicious", 3)):
        score += int(thresholds.get("score_velocity_suspicious", 12))
        codes.append("CARD_VELOCITY")
        reasons.append(
            reason(
                "Card made {count:d} transactions in 1h (suspicious threshold {threshold:d}).",
                count=int(count_1h),
                threshold=int(thresholds.get("card_velocity_1h_suspicious", 3)),
            )
        )

    return score, codes, reasons, evidence


def _family_geo(
    merchant_country: str | None,
    card_country: str | None,
    prior_card: list[dict],
    thresholds: dict[str, Any],
) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []

    prior_countries = {
        r["merchant_country"]
        for r in prior_card
        if pd.notna(r.get("merchant_country"))
    }
    evidence = {"card_merchant_country_history": sorted(prior_countries)}

    min_hist = int(thresholds.get("card_min_history", 3))
    if (
        merchant_country
        and len(prior_card) >= min_hist
        and merchant_country not in prior_countries
    ):
        score += int(thresholds.get("score_geo_new_country", 12))
        codes.append("NEW_MERCHANT_COUNTRY")
        reasons.append(
            reason(
                "Merchant country {country} is new for this card; prior countries={count:d}.",
                country=merchant_country,
                count=len(prior_countries),
            )
        )

    if merchant_country and card_country and merchant_country != card_country:
        score += int(thresholds.get("score_geo_country_mismatch", 4))
        codes.append("CARD_COUNTRY_MISMATCH")
        reasons.append(
            reason(
                "Cardholder country {card_country} differs from merchant country {merchant_country}.",
                card_country=card_country,
                merchant_country=merchant_country,
            )
        )

    return score, codes, reasons, evidence


def _family_merchant_burst(
    ts,
    card_id: str,
    merchant: str,
    prior_merchant: list[dict],
    thresholds: dict[str, Any],
) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []

    cutoff = ts - pd.Timedelta(hours=24)
    window = [r for r in prior_merchant if r["timestamp"] >= cutoff]
    unique_cards = {r["card_id"] for r in window}
    unique_cards.add(card_id)
    burst = len(unique_cards)

    evidence = {"merchant_unique_cards_24h": int(burst)}

    if burst >= int(thresholds.get("merchant_burst_24h_high", 7)):
        score += int(thresholds.get("score_merchant_burst_high", 15))
        codes.append("MERCHANT_BURST_HIGH")
        reasons.append(
            reason(
                "Merchant {merchant} saw {cards:d} unique cards in 24h (high threshold {threshold:d}).",
                merchant=merchant,
                cards=burst,
                threshold=int(thresholds.get("merchant_burst_24h_high", 7)),
            )
        )
    elif burst >= int(thresholds.get("merchant_burst_24h_suspicious", 4)):
        score += int(thresholds.get("score_merchant_burst_suspicious", 8))
        codes.append("MERCHANT_BURST")
        reasons.append(
            reason(
                "Merchant {merchant} saw {cards:d} unique cards in 24h (suspicious threshold {threshold:d}).",
                merchant=merchant,
                cards=burst,
                threshold=int(thresholds.get("merchant_burst_24h_suspicious", 4)),
            )
        )

    return score, codes, reasons, evidence


def _family_sequence(
    tx: dict[str, Any],
    prior_card: list[dict],
    prior_timeline: list[dict],
    geo_codes: list[str],
    velocity_evidence: dict[str, Any],
    thresholds: dict[str, Any],
    card_prior_scores: list[int] | None = None,
) -> tuple[int, list[str], list[str], dict[str, Any]]:
    score = 0
    codes: list[str] = []
    reasons: list[str] = []
    evidence: dict[str, Any] = {}

    ts = tx["timestamp"]
    amount = float(tx["amount"])
    merchant = str(tx["merchant_name"])
    category = str(tx["merchant_category"])
    channel = str(tx["channel"])

    # H1: Rapid merchant switch with amount jump (past only).
    if prior_card:
        prev = prior_card[-1]
        dt_minutes = (ts - prev["timestamp"]).total_seconds() / 60.0
        if dt_minutes <= 10 and str(prev["merchant_name"]) != merchant and amount >= float(prev["amount"]) * 2.0:
            score += int(thresholds.get("score_seq_rapid_switch", 6))
            codes.append("SEQ_RAPID_MERCHANT_SWITCH")
            reasons.append(
                reason(
                    "Merchant switched in {minutes:.1f}m with amount jump ${prev_amount:.2f} -> ${amount:.2f}.",
                    minutes=dt_minutes,
                    prev_amount=float(prev["amount"]),
                    amount=amount,
                )
            )
            evidence["seq_prev_tx_minutes"] = round(dt_minutes, 2)

    # H2: Online amount ramp in 2h window.
    cutoff_2h = ts - pd.Timedelta(hours=2)
    prior_online = [r for r in prior_card if r["timestamp"] >= cutoff_2h and str(r["channel"]) == "online"]
    if channel == "online" and prior_online:
        max_prior = max(float(r["amount"]) for r in prior_online)
        if max_prior >= 20 and amount >= 2.0 * max_prior:
            score += int(thresholds.get("score_seq_amount_ramp", 8))
            codes.append("SEQ_ONLINE_AMOUNT_RAMP")
            reasons.append(
                reason(
                    "Online amount ramped to ${amount:.2f} from prior 2h max ${max_prior:.2f}.",
                    amount=amount,
                    max_prior=max_prior,
                )
            )
            evidence["seq_prior_online_max_2h"] = round(max_prior, 2)

    # H3: High-risk spend after low-value probe.
    cutoff_30m = ts - pd.Timedelta(minutes=30)
    recent = [r for r in prior_card if r["timestamp"] >= cutoff_30m]
    low_probe = any(float(r["amount"]) <= 20 for r in recent)
    if low_probe and amount >= 200 and category in set(thresholds.get("high_risk_categories", [])):
        score += int(thresholds.get("score_seq_hi_after_lo", 9))
        codes.append("SEQ_HIGH_AFTER_LOW")
        reasons.append(
            reason(
                "High-risk spend ${amount:.2f} followed low-value probe(s) in prior 30m window ({count:d} txns).",
                amount=amount,
                count=len(recent),
            )
        )

    # H4: New country plus burst velocity.
    count_1h = int(velocity_evidence.get("card_txn_count_1h", 0))
    if "NEW_MERCHANT_COUNTRY" in geo_codes and count_1h >= int(thresholds.get("card_velocity_1h_suspicious", 3)):
        score += int(thresholds.get("score_seq_burst_new_country", 10))
        codes.append("SEQ_NEW_COUNTRY_WITH_BURST")
        reasons.append(
            reason(
                "New merchant country appears with 1h card burst count {count_1h:d}.",
                count_1h=count_1h,
            )
        )

    # H5: Temporal card concentration in past 30m.
    cutoff_past_30m = ts - pd.Timedelta(minutes=30)
    past_window = [r for r in prior_timeline if r["timestamp"] >= cutoff_past_30m]
    unique_cards = len({str(r["card_id"]) for r in past_window} | {str(tx["card_id"])})
    evidence["temporal_cards_30min"] = unique_cards
    if unique_cards >= int(thresholds.get("temporal_cards_30min_suspicious", 4)):
        score += int(thresholds.get("score_seq_temporal_cluster", 8))
        codes.append("SEQ_TEMPORAL_CARD_CLUSTER")
        reasons.append(
            reason(
                "Temporal cluster has {cards:d} unique cards in past 30m (threshold {threshold:d}).",
                cards=unique_cards,
                threshold=int(thresholds.get("temporal_cards_30min_suspicious", 4)),
            )
        )

    min_hist = int(thresholds.get("card_min_history", 3))

    # H6: Channel anomaly — card historically in-person/ATM, first online transaction.
    if channel == "online" and len(prior_card) >= min_hist:
        prior_online_count = sum(1 for r in prior_card if str(r["channel"]) == "online")
        if prior_online_count == 0:
            score += int(thresholds.get("score_channel_anomaly", 8))
            codes.append("SEQ_CHANNEL_ANOMALY")
            reasons.append(
                reason(
                    "Card's first online transaction after {count:d} prior transactions (all in-person/ATM).",
                    count=len(prior_card),
                )
            )
            evidence["channel_anomaly_prior_count"] = len(prior_card)

    # H7: First-time purchase in a high-risk category.
    high_risk_cats = set(thresholds.get("high_risk_categories", []))
    if category in high_risk_cats and len(prior_card) >= min_hist:
        prior_categories = {str(r["merchant_category"]) for r in prior_card}
        if category not in prior_categories:
            score += int(thresholds.get("score_first_high_risk_category", 7))
            codes.append("SEQ_FIRST_HIGH_RISK_CATEGORY")
            reasons.append(
                reason(
                    "First {category} purchase for this card ({count:d} prior transactions, none in {category}).",
                    category=category,
                    count=len(prior_card),
                )
            )

    # H8: Time-of-day anomaly — transaction in a 4-hour window the card has never used.
    if len(prior_card) >= min_hist and hasattr(ts, "hour"):
        prior_hours = [r["timestamp"].hour for r in prior_card if hasattr(r["timestamp"], "hour")]
        if prior_hours:
            tx_window = ts.hour // 4  # 0-3=0, 4-7=1, 8-11=2, 12-15=3, 16-19=4, 20-23=5
            prior_windows = {h // 4 for h in prior_hours}
            if tx_window not in prior_windows:
                score += int(thresholds.get("score_time_anomaly", 6))
                codes.append("SEQ_TIME_ANOMALY")
                reasons.append(
                    reason(
                        "Transaction at {hour:02d}:xx is outside this card's typical hours (no prior activity in {window_start:02d}:00–{window_end:02d}:59 window).",
                        hour=ts.hour,
                        window_start=tx_window * 4,
                        window_end=tx_window * 4 + 3,
                    )
                )
                evidence["time_anomaly_hour"] = ts.hour
                evidence["time_anomaly_prior_windows"] = sorted(prior_windows)

    # H9: Card risk accumulation — card has multiple prior anomalous transactions.
    if card_prior_scores:
        anomalous_prior = sum(1 for s in card_prior_scores if s >= 25)
        evidence["card_prior_anomalous_count"] = anomalous_prior
        if anomalous_prior >= 3:
            score += int(thresholds.get("score_card_risk_accumulation", 8))
            codes.append("SEQ_CARD_RISK_ACCUMULATION")
            reasons.append(
                reason(
                    "Card has {count:d} prior transactions with elevated risk scores (pattern of sustained anomalies).",
                    count=anomalous_prior,
                )
            )
        elif anomalous_prior >= 2:
            score += int(thresholds.get("score_card_risk_accumulation_low", 4))
            codes.append("SEQ_CARD_RISK_BUILDING")
            reasons.append(
                reason(
                    "Card has {count:d} prior transactions with elevated risk scores.",
                    count=anomalous_prior,
                )
            )

    return score, codes, reasons, evidence


# TEMPORAL SAFETY: this function reads context.after for display only.
# It must never be called from any scoring function.
def _attach_context_views(rows: list[dict]) -> None:
    by_time = sorted(rows, key=lambda r: r["_ts"])

    # Indexes for quick subset scans.
    by_card: dict[str, list[dict]] = {}
    by_device: dict[str, list[dict]] = {}
    by_ip: dict[str, list[dict]] = {}
    by_merchant: dict[str, list[dict]] = {}

    for r in by_time:
        by_card.setdefault(str(r["card_id"]), []).append(r)
        if r.get("device_id"):
            by_device.setdefault(str(r["device_id"]), []).append(r)
        if r.get("ip_address"):
            by_ip.setdefault(str(r["ip_address"]), []).append(r)
        by_merchant.setdefault(str(r["merchant_name"]), []).append(r)

    for r in by_time:
        tx_id = str(r["transaction_id"])
        ts = r["_ts"]

        card_rows = [x for x in by_card[str(r["card_id"])] if str(x["transaction_id"]) != tx_id]
        card_before = [x for x in card_rows if x["_ts"] < ts][-5:]
        card_after = [x for x in card_rows if x["_ts"] > ts][:5]

        device_before: list[dict] = []
        device_after: list[dict] = []
        device_rows = by_device.get(str(r.get("device_id")), []) if r.get("device_id") else []
        if device_rows:
            others = [x for x in device_rows if str(x["transaction_id"]) != tx_id]
            device_before = [x for x in others if x["_ts"] < ts][-5:]
            device_after = [x for x in others if x["_ts"] > ts][:5]

        ip_before: list[dict] = []
        ip_after: list[dict] = []
        ip_rows = by_ip.get(str(r.get("ip_address")), []) if r.get("ip_address") else []
        ip_unique_devices = len({str(x.get("device_id")) for x in ip_rows if x.get("device_id")})
        if ip_rows:
            others = [x for x in ip_rows if str(x["transaction_id"]) != tx_id]
            ip_before = [x for x in others if x["_ts"] < ts][-5:]
            ip_after = [x for x in others if x["_ts"] > ts][:5]

        merchant_rows = [x for x in by_merchant[str(r["merchant_name"])] if str(x["transaction_id"]) != tx_id]
        merchant_before = [x for x in merchant_rows if x["_ts"] < ts][-5:]
        merchant_after = [x for x in merchant_rows if x["_ts"] > ts][:5]
        merchant_amounts = [float(x["amount"]) for x in by_merchant[str(r["merchant_name"])] ]
        merchant_med = float(np.median(merchant_amounts)) if merchant_amounts else 0.0
        merchant_p90 = float(np.percentile(merchant_amounts, 90)) if merchant_amounts else 0.0

        win_start = ts - pd.Timedelta(minutes=30)
        win_end = ts + pd.Timedelta(minutes=30)
        timeline_rows = [x for x in by_time if win_start <= x["_ts"] <= win_end]
        timeline_rows = sorted(timeline_rows, key=lambda x: x["_ts"])

        timeline_cards = len({str(x["card_id"]) for x in timeline_rows})
        timeline_devices = len({str(x["device_id"]) for x in timeline_rows if x.get("device_id")})
        timeline_ips = len({str(x["ip_address"]) for x in timeline_rows if x.get("ip_address")})

        r.setdefault("supporting_evidence", {})
        r["supporting_evidence"]["context"] = {
            "card": {
                "before": [_context_row(x, ts) for x in card_before],
                "after": [_context_row(x, ts) for x in card_after],
            },
            "device": {
                "before": [_context_row(x, ts) for x in device_before],
                "after": [_context_row(x, ts) for x in device_after],
            },
            "ip": {
                "before": [_context_row(x, ts) for x in ip_before],
                "after": [_context_row(x, ts) for x in ip_after],
                "unique_devices": ip_unique_devices,
            },
            "merchant": {
                "before": [_context_row(x, ts) for x in merchant_before],
                "after": [_context_row(x, ts) for x in merchant_after],
                "median_amount": round(merchant_med, 2),
                "p90_amount": round(merchant_p90, 2),
                "current_multiple_vs_median": round(float(r["amount"]) / merchant_med, 2) if merchant_med > 0 else 0,
            },
            "timeline": {
                "summary": {
                    "cards": timeline_cards,
                    "devices": timeline_devices,
                    "ips": timeline_ips,
                },
                "rows": [_timeline_row(x, ts, tx_id) for x in timeline_rows],
            },
        }


def _context_row(r: dict[str, Any], ts) -> dict[str, Any]:
    return {
        "transaction_id": r["transaction_id"],
        "timestamp": r["timestamp"],
        "card_id": r["card_id"],
        "amount": r["amount"],
        "merchant_name": r["merchant_name"],
        "merchant_category": r["merchant_category"],
        "channel": r["channel"],
        "is_flagged": r.get("is_flagged", False),
        "fraud_score": r.get("fraud_score", 0),
        "delta_minutes": round((r["_ts"] - ts).total_seconds() / 60.0, 1),
    }


def _timeline_row(r: dict[str, Any], ts, current_tx_id: str) -> dict[str, Any]:
    return {
        "transaction_id": r["transaction_id"],
        "delta_minutes": round((r["_ts"] - ts).total_seconds() / 60.0, 1),
        "timestamp": r["timestamp"],
        "card_id": r["card_id"],
        "device_id": r.get("device_id"),
        "ip_address": r.get("ip_address"),
        "merchant_name": r["merchant_name"],
        "amount": r["amount"],
        "is_flagged": r.get("is_flagged", False),
        "is_current": str(r["transaction_id"]) == current_tx_id,
    }


def _risk_label(score: int) -> str:
    for label, (lo, hi) in T.RISK_LABEL_BANDS.items():
        if lo <= score <= hi:
            return label
    return "low"


def _mad(series: pd.Series) -> float:
    series = series.dropna()
    if len(series) == 0:
        return 1.0
    med = float(series.median())
    return float((series - med).abs().median()) or 1.0
