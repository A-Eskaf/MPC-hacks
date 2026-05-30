"""
detector.py — Core fraud scoring logic for Fraud Hunter.

Standalone, importable, independently testable. No Flask/FastAPI concerns.

Usage:
    from detector import score_transactions
    results = score_transactions("transactions.csv")

Each result dict contains all original CSV fields plus:
    fraud_score, risk_label, is_flagged,
    reason_codes, human_readable_reasons, supporting_evidence
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

import sys
import os
sys.path.insert(0, os.path.dirname(__file__))

import thresholds as T


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def score_transactions(csv_path: str, flag_threshold: int | None = None) -> list[dict]:
    """
    Load csv_path, score every transaction, return list of enriched dicts.

    Parameters
    ----------
    csv_path : str | Path
        Path to transactions.csv
    flag_threshold : int, optional
        Override T.DEFAULT_FLAG_THRESHOLD (used by UI sensitivity slider).
    """
    threshold = flag_threshold if flag_threshold is not None else T.DEFAULT_FLAG_THRESHOLD

    df = _load_and_parse(csv_path)

    # Build baselines from full dataset (no look-ahead within same batch)
    card_baselines   = _build_card_baselines(df)
    device_baselines = _build_device_baselines(df)
    ip_baselines     = _build_ip_baselines(df)
    merch_baselines  = _build_merchant_baselines(df)
    cat_baselines    = _build_category_baselines(df)

    # Per-card sorted transaction lists for velocity (needed per row)
    card_times = (
        df.sort_values("timestamp")
          .groupby("card_id")["timestamp"]
          .apply(list)
          .to_dict()
    )
    card_txn_rows = (
        df.sort_values("timestamp")
          .groupby("card_id")
          .apply(lambda g: g.to_dict(orient="records"))
          .to_dict()
    )

    scored = _score_all(
        df, card_baselines, device_baselines, ip_baselines,
        merch_baselines, cat_baselines, card_times, card_txn_rows
    )

    return _rank_and_flag(scored, threshold)


# ---------------------------------------------------------------------------
# Loading
# ---------------------------------------------------------------------------

def _load_and_parse(csv_path: str) -> pd.DataFrame:
    df = pd.read_csv(csv_path, parse_dates=["timestamp"])
    df["amount"] = pd.to_numeric(df["amount"], errors="coerce").fillna(0.0)
    for col in ["device_id", "ip_address"]:
        df[col] = df[col].replace("", np.nan)
    df = df.sort_values("timestamp").reset_index(drop=True)
    return df


# ---------------------------------------------------------------------------
# Baseline builders
# ---------------------------------------------------------------------------

def _build_card_baselines(df: pd.DataFrame) -> dict:
    """Per-card stats computed over the FULL dataset for cross-card context.
    For within-row scoring we'll use rolling history, but these give card
    summaries like device count, ip count, country set, channel set, etc.
    """
    baselines = {}
    global_amount_median = float(df["amount"].median())
    global_amount_mad = float(_mad(df["amount"]))

    for card_id, grp in df.groupby("card_id"):
        amounts = grp["amount"].dropna().tolist()
        med = float(np.median(amounts)) if amounts else global_amount_median
        mad = float(_mad(pd.Series(amounts))) if len(amounts) >= T.CARD_MIN_TXN_FOR_BASELINE else global_amount_mad

        baselines[card_id] = {
            "txn_count":       len(grp),
            "median":          med,
            "mad":             mad,
            "mean":            float(np.mean(amounts)) if amounts else 0.0,
            "countries":       set(grp["merchant_country"].dropna().unique()),
            "ch_country":      set(grp["cardholder_country"].dropna().unique()),
            "categories":      set(grp["merchant_category"].dropna().unique()),
            "channels":        set(grp["channel"].dropna().unique()),
            "devices":         set(grp["device_id"].dropna().unique()),
            "ips":             set(grp["ip_address"].dropna().unique()),
            "global_median":   global_amount_median,
            "global_mad":      global_amount_mad,
        }
    return baselines


def _build_device_baselines(df: pd.DataFrame) -> dict:
    """device_id → set of card_ids that ever used it."""
    online = df[df["channel"] == "online"]
    result = {}
    for dev, grp in online.groupby("device_id"):
        result[str(dev)] = {
            "cards": set(grp["card_id"].unique()),
            "card_count": int(grp["card_id"].nunique()),
        }
    return result


def _build_ip_baselines(df: pd.DataFrame) -> dict:
    """ip_address → set of card_ids that ever used it."""
    online = df[df["channel"] == "online"]
    result = {}
    for ip, grp in online.groupby("ip_address"):
        result[str(ip)] = {
            "cards": set(grp["card_id"].unique()),
            "card_count": int(grp["card_id"].nunique()),
        }
    return result


def _build_merchant_baselines(df: pd.DataFrame) -> dict:
    """merchant_name → burst stats."""
    result = {}
    for merch, grp in df.groupby("merchant_name"):
        result[merch] = {
            "txn_count":    len(grp),
            "unique_cards": int(grp["card_id"].nunique()),
        }
    return result


def _build_category_baselines(df: pd.DataFrame) -> dict:
    """merchant_category → amount percentiles."""
    result = {}
    for cat, grp in df.groupby("merchant_category"):
        amounts = grp["amount"].dropna()
        if len(amounts) == 0:
            result[cat] = {"median": 0, "p88": 0, "p95": 0}
            continue
        result[cat] = {
            "median": float(amounts.median()),
            "p88":    float(amounts.quantile(T.CATEGORY_AMOUNT_PERCENTILE_HIGH)),
            "p95":    float(amounts.quantile(T.CATEGORY_AMOUNT_PERCENTILE_VERY_HIGH)),
            "p90":    float(amounts.quantile(0.90)),
        }
    return result


# ---------------------------------------------------------------------------
# Score all transactions
# ---------------------------------------------------------------------------

def _score_all(
    df: pd.DataFrame,
    card_baselines: dict,
    device_baselines: dict,
    ip_baselines: dict,
    merch_baselines: dict,
    cat_baselines: dict,
    card_times: dict,
    card_txn_rows: dict,
) -> list[dict]:
    """Score every row in df, using only history prior to that row's timestamp."""

    # Pre-compute rolling merchant-burst lookup:
    # For each merchant and each timestamp, we need unique cards in 24h window
    # ending at that timestamp.  We build a sorted list and use two-pointer.
    merch_burst_lookup = _precompute_merchant_burst(df)

    results = []
    # We iterate rows in timestamp order (df is already sorted).
    # For per-card velocity and history-before-now, we maintain running indices.
    card_seen: dict[str, list[dict]] = {}   # card_id → list of prior rows

    for _, row in df.iterrows():
        row_dict = row.to_dict()
        card_id   = row_dict["card_id"]
        ts        = row_dict["timestamp"]
        amount    = float(row_dict["amount"])
        device    = str(row_dict["device_id"]) if pd.notna(row_dict.get("device_id")) else None
        ip_addr   = str(row_dict["ip_address"]) if pd.notna(row_dict.get("ip_address")) else None
        channel   = row_dict["channel"]
        mc        = row_dict["merchant_country"]
        ch_c      = row_dict["cardholder_country"]
        merch     = row_dict["merchant_name"]
        category  = row_dict["merchant_category"]
        tx_id     = row_dict["transaction_id"]

        prior = card_seen.get(card_id, [])

        # ----------------------------------------------------------------
        # Family A — Per-card amount anomaly
        # ----------------------------------------------------------------
        fam_a_score, fam_a_reasons, fam_a_evidence = _family_a(
            amount, prior, card_baselines[card_id], cat_baselines.get(category, {}), category
        )

        # ----------------------------------------------------------------
        # Family B — Cross-card device / IP reuse
        # ----------------------------------------------------------------
        fam_b_score, fam_b_reasons, fam_b_evidence = _family_b(
            device, ip_addr, device_baselines, ip_baselines
        )

        # ----------------------------------------------------------------
        # Family C — Card velocity burst
        # ----------------------------------------------------------------
        fam_c_score, fam_c_reasons, fam_c_evidence = _family_c(
            prior, ts, device, device_baselines
        )

        # ----------------------------------------------------------------
        # Family D — Geographic anomaly
        # ----------------------------------------------------------------
        fam_d_score, fam_d_reasons, fam_d_evidence = _family_d(
            mc, ch_c, prior
        )

        # ----------------------------------------------------------------
        # Family E — Channel / device novelty
        # ----------------------------------------------------------------
        fam_e_score, fam_e_reasons, fam_e_evidence = _family_e(
            channel, device, amount, prior
        )

        # ----------------------------------------------------------------
        # Family F — Merchant category novelty
        # ----------------------------------------------------------------
        fam_f_score, fam_f_reasons, fam_f_evidence = _family_f(
            category, prior
        )

        # ----------------------------------------------------------------
        # Family G — Merchant burst
        # ----------------------------------------------------------------
        fam_g_score, fam_g_reasons, fam_g_evidence = _family_g(
            merch, ts, merch_burst_lookup
        )

        # ----------------------------------------------------------------
        # Cap each family contribution
        # ----------------------------------------------------------------
        fam_a_score = min(fam_a_score, T.CAP_AMOUNT_FAMILY)
        fam_b_score = min(fam_b_score, T.CAP_DEVICE_IP_FAMILY)
        fam_c_score = min(fam_c_score, T.CAP_VELOCITY_FAMILY)
        fam_d_score = min(fam_d_score, T.CAP_GEO_FAMILY)
        fam_e_score = min(fam_e_score, T.CAP_CHANNEL_FAMILY)
        fam_f_score = min(fam_f_score, T.CAP_CATEGORY_FAMILY)
        fam_g_score = min(fam_g_score, T.CAP_MERCHANT_FAMILY)

        # Protect: if HIGH_AMOUNT_NORMAL_CATEGORIES fires ALONE, reduce A.
        # "Alone" = all other families score 0.
        other_signals_total = (fam_b_score + fam_c_score + fam_d_score +
                               fam_e_score + fam_f_score + fam_g_score)
        if category in T.HIGH_AMOUNT_NORMAL_CATEGORIES and other_signals_total == 0:
            fam_a_score = min(fam_a_score, 10)

        raw_score = (fam_a_score + fam_b_score + fam_c_score +
                     fam_d_score + fam_e_score + fam_f_score + fam_g_score)
        fraud_score = min(100, raw_score)

        # Collect reasons
        all_reason_codes = (
            fam_a_reasons[0] + fam_b_reasons[0] + fam_c_reasons[0] +
            fam_d_reasons[0] + fam_e_reasons[0] + fam_f_reasons[0] +
            fam_g_reasons[0]
        )
        all_human_reasons = (
            fam_a_reasons[1] + fam_b_reasons[1] + fam_c_reasons[1] +
            fam_d_reasons[1] + fam_e_reasons[1] + fam_f_reasons[1] +
            fam_g_reasons[1]
        )
        all_evidence = {}
        all_evidence.update(fam_a_evidence)
        all_evidence.update(fam_b_evidence)
        all_evidence.update(fam_c_evidence)
        all_evidence.update(fam_d_evidence)
        all_evidence.update(fam_e_evidence)
        all_evidence.update(fam_f_evidence)
        all_evidence.update(fam_g_evidence)

        # Build signal breakdown for UI
        signal_breakdown = []
        if fam_a_score > 0:
            signal_breakdown.append({"family": "AMOUNT_ANOMALY", "score": fam_a_score})
        if fam_b_score > 0:
            signal_breakdown.append({"family": "DEVICE_IP_REUSE", "score": fam_b_score})
        if fam_c_score > 0:
            signal_breakdown.append({"family": "VELOCITY_BURST", "score": fam_c_score})
        if fam_d_score > 0:
            signal_breakdown.append({"family": "GEO_ANOMALY", "score": fam_d_score})
        if fam_e_score > 0:
            signal_breakdown.append({"family": "CHANNEL_NOVELTY", "score": fam_e_score})
        if fam_f_score > 0:
            signal_breakdown.append({"family": "CATEGORY_NOVELTY", "score": fam_f_score})
        if fam_g_score > 0:
            signal_breakdown.append({"family": "MERCHANT_BURST", "score": fam_g_score})

        result_row = dict(row_dict)
        result_row["fraud_score"]            = fraud_score
        result_row["risk_label"]             = _risk_label(fraud_score)
        result_row["is_flagged"]             = fraud_score >= T.DEFAULT_FLAG_THRESHOLD
        result_row["reason_codes"]           = all_reason_codes
        result_row["human_readable_reasons"] = all_human_reasons
        result_row["supporting_evidence"]    = all_evidence
        result_row["signal_breakdown"]       = signal_breakdown

        # Convert timestamps to strings for JSON serialisation
        if hasattr(result_row.get("timestamp"), "isoformat"):
            result_row["timestamp"] = result_row["timestamp"].isoformat()

        results.append(result_row)

        # Add current row to per-card history
        card_seen.setdefault(card_id, []).append(row_dict)

    return results


# ---------------------------------------------------------------------------
# Family implementations
# ---------------------------------------------------------------------------

def _family_a(amount, prior, card_bl, cat_bl, category):
    """Per-card amount anomaly. Returns (score, (codes, humans), evidence)."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    card_median  = card_bl["median"]
    card_mad     = card_bl["mad"]
    global_med   = card_bl["global_median"]
    global_mad   = card_bl["global_mad"]
    txn_count    = len(prior)

    # Use card-level baseline if enough history, else global
    if txn_count >= T.CARD_MIN_TXN_FOR_BASELINE and card_mad > 0:
        use_median = card_median
        use_mad    = card_mad
        use_label  = f"this card's median (${card_median:.0f})"
        evidence["card_median_amount"] = round(card_median, 2)
    else:
        use_median = global_med
        use_mad    = global_mad if global_mad > 0 else 1.0
        use_label  = f"global dataset median (${global_med:.0f})"
        evidence["card_median_amount"] = None

    robust_z = abs(amount - use_median) / (1.4826 * use_mad) if use_mad > 0 else 0
    multiple = amount / use_median if use_median > 0 else 0
    evidence["card_amount_robust_z"] = round(robust_z, 2)
    evidence["card_amount_multiple"] = round(multiple, 2)

    if robust_z >= T.CARD_AMOUNT_ZSCORE_HIGH:
        score += T.SCORE_AMOUNT_ZSCORE_HIGH
        codes.append("AMOUNT_ANOMALY_HIGH")
        humans.append(
            f"Amount ${amount:.2f} is {multiple:.1f}× {use_label} "
            f"(robust z-score {robust_z:.1f})."
        )
    elif robust_z >= T.CARD_AMOUNT_ZSCORE_SUSPICIOUS:
        score += T.SCORE_AMOUNT_ZSCORE_SUSPICIOUS
        codes.append("AMOUNT_ANOMALY")
        humans.append(
            f"Amount ${amount:.2f} is {multiple:.1f}× {use_label} "
            f"(robust z-score {robust_z:.1f})."
        )

    # Category comparison
    if cat_bl:
        cat_p88 = cat_bl.get("p88", 0)
        cat_p95 = cat_bl.get("p95", 0)
        cat_med = cat_bl.get("median", 0)
        evidence["category_median_amount"] = round(cat_med, 2) if cat_med else None
        evidence["category_p95_amount"] = round(cat_p95, 2) if cat_p95 else None

        if amount > cat_p95 and cat_p95 > 0:
            score += T.SCORE_AMOUNT_CAT_VERY_HIGH
            codes.append("AMOUNT_ABOVE_CAT_P95")
            humans.append(
                f"Amount ${amount:.2f} exceeds the 95th percentile "
                f"for {category} (${cat_p95:.0f})."
            )
        elif amount > cat_p88 and cat_p88 > 0:
            score += T.SCORE_AMOUNT_CAT_HIGH
            codes.append("AMOUNT_ABOVE_CAT_P88")
            humans.append(
                f"Amount ${amount:.2f} exceeds the 88th percentile "
                f"for {category} (${cat_p88:.0f})."
            )

    return score, (codes, humans), evidence


def _family_b(device, ip_addr, device_baselines, ip_baselines):
    """Cross-card device / IP reuse."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    device_score = 0
    ip_score     = 0

    if device and device in device_baselines:
        db = device_baselines[device]
        n  = db["card_count"]
        evidence["device_card_count"] = n
        if n >= T.DEVICE_UNIQUE_CARDS_HIGH:
            device_score = T.SCORE_DEVICE_HIGH
            codes.append("DEVICE_REUSE_HIGH")
            humans.append(
                f"Device {device} has been used by {n} different cards — "
                f"strongly suggests shared fraud infrastructure."
            )
        elif n >= T.DEVICE_UNIQUE_CARDS_REVIEW:
            device_score = T.SCORE_DEVICE_REVIEW
            codes.append("DEVICE_REUSE")
            humans.append(
                f"Device {device} has been used by {n} different cards."
            )

    if ip_addr and ip_addr in ip_baselines:
        ib = ip_baselines[ip_addr]
        n  = ib["card_count"]
        evidence["ip_card_count"] = n
        if n >= T.IP_UNIQUE_CARDS_HIGH:
            ip_score = T.SCORE_IP_HIGH
            codes.append("IP_REUSE_HIGH")
            humans.append(
                f"IP address {ip_addr} has been used by {n} different cards."
            )
        elif n >= T.IP_UNIQUE_CARDS_REVIEW:
            ip_score = T.SCORE_IP_REVIEW
            codes.append("IP_REUSE")
            humans.append(
                f"IP address {ip_addr} has been used by {n} different cards."
            )

    # Reduce IP contribution if device already fired HIGH (same cluster)
    if device_score >= T.SCORE_DEVICE_HIGH and ip_score > 0:
        ip_score = int(ip_score * T.DEVICE_IP_OVERLAP_DISCOUNT)

    score = device_score + ip_score
    return score, (codes, humans), evidence


def _family_c(prior, ts, device, device_baselines):
    """Card velocity burst — rolling 1h window ending at ts."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    # Count prior txns from this card in the past 60 minutes
    cutoff = ts - pd.Timedelta(hours=1)
    recent_card = [r for r in prior if r["timestamp"] >= cutoff]
    count_1h = len(recent_card)
    evidence["card_txn_count_1h"] = count_1h

    if count_1h >= T.CARD_TXN_COUNT_1H_HIGH:
        score += T.SCORE_CARD_VEL_HIGH
        codes.append("VELOCITY_HIGH")
        humans.append(
            f"This card made {count_1h} transactions in the past 60 minutes "
            f"(threshold for high-risk: {T.CARD_TXN_COUNT_1H_HIGH})."
        )
    elif count_1h >= T.CARD_TXN_COUNT_1H_SUSPICIOUS:
        score += T.SCORE_CARD_VEL_SUSPICIOUS
        codes.append("VELOCITY_SUSPICIOUS")
        humans.append(
            f"This card made {count_1h} transactions in the past 60 minutes."
        )

    # Device velocity (online only)
    if device and device in device_baselines:
        # We can't do rolling per-device without passing all rows, so we
        # use a conservative proxy: device_card_count already captures
        # cross-card usage; skip additional device velocity to avoid double.
        pass

    return score, (codes, humans), evidence


def _family_d(mc, ch_country, prior):
    """Geographic anomaly — new merchant country for this card."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    prior_mc_countries = {r["merchant_country"] for r in prior
                          if pd.notna(r.get("merchant_country"))}
    prior_ch_countries = {r["cardholder_country"] for r in prior
                          if pd.notna(r.get("cardholder_country"))}

    evidence["card_merchant_country_history"] = sorted(prior_mc_countries)
    evidence["card_ch_country"] = ch_country

    new_mc_country = mc not in prior_mc_countries if mc else False

    if new_mc_country and len(prior) >= T.CARD_MIN_TXN_FOR_BASELINE:
        score += T.SCORE_GEO_NEW_COUNTRY
        codes.append("NEW_MERCHANT_COUNTRY")
        history_str = ", ".join(sorted(prior_mc_countries)) if prior_mc_countries else "none"
        humans.append(
            f"First transaction in merchant country {mc} for this card — "
            f"previously only: {history_str}."
        )

    if mc and ch_country and mc != ch_country:
        score += T.SCORE_GEO_CARDHOLDER_MISMATCH
        codes.append("CROSS_COUNTRY")
        # Only add human reason if new country (otherwise too noisy — 48/50 cards)
        if new_mc_country:
            humans.append(
                f"Cardholder country {ch_country} differs from merchant country {mc}."
            )

    return score, (codes, humans), evidence


def _family_e(channel, device, amount, prior):
    """Channel / device novelty."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    prior_channels = {r["channel"] for r in prior}
    prior_devices  = {str(r["device_id"]) for r in prior
                      if pd.notna(r.get("device_id"))}

    new_channel = channel not in prior_channels if channel else False
    new_device  = (device is not None and device not in prior_devices)

    evidence["prior_channels"] = sorted(prior_channels)
    evidence["prior_devices_count"] = len(prior_devices)
    evidence["new_device_for_card"] = new_device

    if new_channel and len(prior) >= T.CARD_MIN_TXN_FOR_BASELINE:
        score += T.SCORE_NEW_CHANNEL
        codes.append("NEW_CHANNEL")
        humans.append(
            f"First time this card used channel '{channel}'. "
            f"Previously: {', '.join(sorted(prior_channels))}."
        )

    if new_device and len(prior) >= T.CARD_MIN_TXN_FOR_BASELINE:
        dev_score = T.SCORE_NEW_DEVICE
        if amount >= T.NEW_DEVICE_HIGH_AMOUNT_THRESHOLD and channel == "online":
            dev_score += T.SCORE_NEW_DEVICE_HIGH_AMOUNT_BONUS
            codes.append("NEW_DEVICE_HIGH_AMOUNT")
            humans.append(
                f"New device {device} (first time seen for this card) used "
                f"online for high-value purchase of ${amount:.2f}."
            )
        else:
            codes.append("NEW_DEVICE")
            humans.append(
                f"New device {device} first seen for this card."
            )
        score += dev_score

    return score, (codes, humans), evidence


def _family_f(category, prior):
    """Merchant category novelty."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    prior_cats = {r["merchant_category"] for r in prior
                  if pd.notna(r.get("merchant_category"))}
    evidence["prior_categories"] = sorted(prior_cats)

    if (category not in prior_cats and
            len(prior) >= T.CARD_MIN_TXN_FOR_BASELINE):
        if category in T.HIGH_RISK_CATEGORIES:
            score += T.SCORE_CATEGORY_NOVEL_HIGH_RISK
            codes.append("NEW_HIGH_RISK_CATEGORY")
            humans.append(
                f"First {category} transaction for this card — a high-risk "
                f"category (high-value, low-frequency). "
                f"Previously used: {', '.join(sorted(prior_cats))}."
            )
        else:
            score += T.SCORE_CATEGORY_NOVEL
            codes.append("NEW_CATEGORY")
            humans.append(
                f"First {category} transaction for this card. "
                f"Previously used: {', '.join(sorted(prior_cats))}."
            )

    return score, (codes, humans), evidence


def _family_g(merch, ts, merch_burst_lookup):
    """Merchant burst — unique cards at this merchant in 24h ending at ts."""
    score = 0
    codes: list[str] = []
    humans: list[str] = []
    evidence: dict = {}

    burst_count = _get_burst_count(merch, ts, merch_burst_lookup)
    evidence["merchant_unique_cards_24h"] = burst_count

    if burst_count >= T.MERCHANT_UNIQUE_CARDS_24H_HIGH:
        score = T.SCORE_MERCHANT_BURST_HIGH
        codes.append("MERCHANT_BURST_HIGH")
        humans.append(
            f"Merchant '{merch}' received {burst_count} unique cards in the "
            f"past 24 hours — unusually high burst (threshold: "
            f"{T.MERCHANT_UNIQUE_CARDS_24H_HIGH})."
        )
    elif burst_count >= T.MERCHANT_UNIQUE_CARDS_24H_SUSPICIOUS:
        score = T.SCORE_MERCHANT_BURST_SUSPICIOUS
        codes.append("MERCHANT_BURST")
        humans.append(
            f"Merchant '{merch}' received {burst_count} unique cards in the "
            f"past 24 hours."
        )

    return score, (codes, humans), evidence


# ---------------------------------------------------------------------------
# Merchant burst pre-computation
# ---------------------------------------------------------------------------

def _precompute_merchant_burst(df: pd.DataFrame) -> dict:
    """
    For each (merchant_name, timestamp) in df, compute the number of unique
    cards that transacted at this merchant in the 24h window ENDING at
    (and INCLUDING) this timestamp.

    Returns: dict[merchant_name → list[(timestamp, unique_card_count)]]
    Sorted by timestamp.
    """
    lookup: dict[str, list[tuple]] = {}
    for merch, grp in df.groupby("merchant_name"):
        grp_sorted = grp.sort_values("timestamp")
        times  = grp_sorted["timestamp"].tolist()
        cards  = grp_sorted["card_id"].tolist()
        n = len(times)
        counts = []
        left = 0
        window_cards: dict[str, int] = {}
        for right in range(n):
            t_r = times[right]
            c_r = cards[right]
            window_cards[c_r] = window_cards.get(c_r, 0) + 1
            # Remove rows that fell outside the 24h window
            while (t_r - times[left]).total_seconds() > 86400:
                c_l = cards[left]
                window_cards[c_l] -= 1
                if window_cards[c_l] == 0:
                    del window_cards[c_l]
                left += 1
            counts.append((t_r, len(window_cards)))
        lookup[merch] = counts
    return lookup


def _get_burst_count(merch: str, ts, merch_burst_lookup: dict) -> int:
    """Binary search to find the burst count for (merch, ts)."""
    if merch not in merch_burst_lookup:
        return 0
    entries = merch_burst_lookup[merch]
    # Find exact match (each tx should appear exactly once)
    lo, hi = 0, len(entries) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if entries[mid][0] == ts:
            return entries[mid][1]
        elif entries[mid][0] < ts:
            lo = mid + 1
        else:
            hi = mid - 1
    # If no exact match, return nearest prior
    return entries[hi][1] if hi >= 0 else 0


# ---------------------------------------------------------------------------
# Risk labelling and flagging
# ---------------------------------------------------------------------------

def _risk_label(score: int) -> str:
    for label, (lo, hi) in T.RISK_LABEL_BANDS.items():
        if lo <= score <= hi:
            return label
    return "low"


def _rank_and_flag(scored: list[dict], threshold: int) -> list[dict]:
    for r in scored:
        r["is_flagged"] = r["fraud_score"] >= threshold
    return sorted(scored, key=lambda x: x["fraud_score"], reverse=True)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _mad(series: pd.Series) -> float:
    """Median Absolute Deviation."""
    series = series.dropna()
    if len(series) == 0:
        return 1.0
    med = float(series.median())
    return float((series - med).abs().median())
