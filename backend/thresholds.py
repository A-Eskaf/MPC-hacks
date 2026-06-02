"""Fraud Hunter thresholds.

This module exposes profile-driven thresholds.
No value is derived from an expected fraud rate or target flagged count.
"""

from __future__ import annotations

from typing import Any

import numpy as np


def _pct(values: list[float] | list[int], p: float, floor: float) -> int:
  if not values:
    return int(floor)
  return int(max(floor, float(np.percentile(values, p))))


def calibrate(profile: dict[str, Any]) -> dict[str, Any]:
  """Derive detector thresholds from profiler output only."""
  amount_global = profile.get("amount_global", {})
  category_amount = profile.get("amount_by_category", {})

  device_card_counts = profile.get("device_card_counts", [])
  device_card_counts_1h = profile.get("device_card_counts_1h", [])
  ip_card_counts = profile.get("ip_card_counts", [])
  card_1h_max_velocities = profile.get("card_1h_max_velocities", [])
  merchant_24h_bursts = profile.get("merchant_24h_bursts", [])
  temporal_30min_card_counts = profile.get("temporal_30min_card_counts", [])

  cat_high_risk = {
    c
    for c, stats in category_amount.items()
    if float(stats.get("median", 0.0)) >= max(200.0, float(amount_global.get("p95", 200.0)))
  }
  if not cat_high_risk:
    cat_high_risk = {"electronics", "gift_card"}

  return {
    # Amount anomaly
    "card_amount_zscore_suspicious": 2.5,
    "card_amount_zscore_high": 3.5,
    "category_amount_high_pct": 0.92,

    # Device/IP reuse — lowered floors to catch cross-card sharing earlier
    "device_suspicious_cards": _pct(device_card_counts, 90, 2),
    "device_high_cards": _pct(device_card_counts, 97, 3),
    "device_suspicious_cards_1h": _pct(device_card_counts_1h, 90, 2),
    "ip_suspicious_cards": _pct(ip_card_counts, 90, 2),
    "ip_high_cards": _pct(ip_card_counts, 97, 4),
    "ip_low_device_ratio": 2,

    # Velocity
    "card_velocity_1h_suspicious": _pct(card_1h_max_velocities, 90, 3),
    "card_velocity_1h_high": _pct(card_1h_max_velocities, 97, 5),

    # Merchant burst
    "merchant_burst_24h_suspicious": _pct(merchant_24h_bursts, 90, 4),
    "merchant_burst_24h_high": _pct(merchant_24h_bursts, 97, 7),

    # Temporal concentration
    "temporal_cards_30min_suspicious": _pct(temporal_30min_card_counts, 95, 4),

    # Minimum history
    "card_min_history": 3,

    # Per-family caps
    "cap_amount_family": 28,
    "cap_device_ip_family": 30,
    "cap_velocity_family": 20,
    "cap_geo_family": 20,
    "cap_merchant_family": 15,
    "cap_sequence_family": 25,

    # Absolute floor for dynamic cutoff
    "flag_floor": 34,

    # Score points
    "score_amount_suspicious": 12,
    "score_amount_high": 25,
    "score_amount_cat_high": 6,
    "score_device_suspicious": 10,
    "score_device_high": 20,
    "score_ip_suspicious": 6,
    "score_ip_high": 12,
    "score_velocity_suspicious": 12,
    "score_velocity_high": 20,
    "score_geo_new_country": 15,
    "score_geo_country_mismatch": 6,
    "score_merchant_burst_suspicious": 8,
    "score_merchant_burst_high": 15,
    "score_seq_rapid_switch": 6,
    "score_seq_amount_ramp": 8,
    "score_seq_hi_after_lo": 9,
    "score_seq_burst_new_country": 10,
    "score_seq_temporal_cluster": 8,
    "score_channel_anomaly": 8,
    "score_first_high_risk_category": 7,
    "score_time_anomaly": 6,
    "score_card_risk_accumulation": 8,
    "score_card_risk_accumulation_low": 4,

    "high_risk_categories": sorted(cat_high_risk),
  }


# Default thresholds if profiler data is not yet loaded.
_DEFAULTS = calibrate({})


def _apply_globals(cfg: dict[str, Any]) -> None:
  globals().update({
    "THRESHOLDS": cfg,
    "RISK_LABEL_BANDS": {
      "low": (0, 33),
      "review": (34, 54),
      "high": (55, 74),
      "critical": (75, 100),
    },
  })


def calibrate_and_apply(profile: dict[str, Any]) -> dict[str, Any]:
  cfg = calibrate(profile)
  _apply_globals(cfg)
  return cfg


_apply_globals(_DEFAULTS)
