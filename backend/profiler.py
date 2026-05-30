"""
profiler.py — Dataset profiling for Fraud Hunter.

Run once at startup (or standalone) to compute all distribution stats from
transactions.csv and write docs/data_profile.md.

Usage:
    python backend/profiler.py
    # or imported:
    from profiler import run_profiler
    profile = run_profiler("transactions.csv")
"""

import os
import sys
import json
from pathlib import Path
from datetime import timedelta

import numpy as np
import pandas as pd


DOCS_DIR = Path(__file__).parent.parent / "docs"
DOCS_DIR.mkdir(exist_ok=True)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def pct(df_series, q):
    return float(np.percentile(df_series.dropna(), q * 100))


def rolling_window_max(times_sorted, window_seconds):
    """Return max count in any rolling window of given width (seconds)."""
    if len(times_sorted) == 0:
        return 0
    ts = np.array([t.timestamp() for t in times_sorted])
    max_count = 1
    left = 0
    for right in range(len(ts)):
        while ts[right] - ts[left] > window_seconds:
            left += 1
        max_count = max(max_count, right - left + 1)
    return max_count


# ---------------------------------------------------------------------------
# main profiler
# ---------------------------------------------------------------------------

def run_profiler(csv_path: str, verbose: bool = True) -> dict:
    csv_path = Path(csv_path)
    df = pd.read_csv(csv_path, parse_dates=["timestamp"])
    df["amount"] = pd.to_numeric(df["amount"], errors="coerce")

    # normalise nullable string columns
    for col in ["device_id", "ip_address"]:
        df[col] = df[col].replace("", np.nan)

    profile = {}

    # -----------------------------------------------------------------------
    # 0.1 Dataset basics
    # -----------------------------------------------------------------------
    basics = {}
    basics["row_count"] = len(df)
    basics["columns"] = list(df.columns)
    basics["dtypes"] = {c: str(df[c].dtype) for c in df.columns}
    basics["date_min"] = str(df["timestamp"].min())
    basics["date_max"] = str(df["timestamp"].max())
    basics["date_span_days"] = (df["timestamp"].max() - df["timestamp"].min()).days
    basics["null_counts"] = df.isnull().sum().to_dict()

    # missingness audit
    online_mask = df["channel"] == "online"
    viol_device = df[~online_mask & df["device_id"].notna()]
    viol_device2 = df[online_mask & df["device_id"].isna()]
    viol_ip = df[~online_mask & df["ip_address"].notna()]
    viol_ip2 = df[online_mask & df["ip_address"].isna()]
    basics["missingness_violations"] = {
        "non_online_has_device_id": len(viol_device),
        "online_missing_device_id": len(viol_device2),
        "non_online_has_ip_address": len(viol_ip),
        "online_missing_ip_address": len(viol_ip2),
    }
    profile["basics"] = basics

    # -----------------------------------------------------------------------
    # 0.2 Card-level distributions
    # -----------------------------------------------------------------------
    card_groups = df.groupby("card_id")
    card_txn_counts = card_groups["transaction_id"].count()
    card_amount_median = card_groups["amount"].median()
    card_amount_mean = card_groups["amount"].mean()
    card_amount_p90 = card_groups["amount"].quantile(0.90)
    card_amount_p99 = card_groups["amount"].quantile(0.99)
    card_amount_max = card_groups["amount"].max()
    card_unique_merchant = card_groups["merchant_name"].nunique()
    card_unique_cat = card_groups["merchant_category"].nunique()
    card_unique_ch_country = card_groups["cardholder_country"].nunique()
    card_unique_mc_country = card_groups["merchant_country"].nunique()
    card_unique_channel = card_groups["channel"].nunique()
    card_unique_device = card_groups["device_id"].nunique()
    card_unique_ip = card_groups["ip_address"].nunique()

    def _dist(s):
        return {
            "min": float(s.min()), "max": float(s.max()),
            "median": float(s.median()), "mean": float(s.mean()),
            "p25": float(s.quantile(0.25)), "p75": float(s.quantile(0.75)),
        }

    card_stats = {
        "unique_card_count": int(df["card_id"].nunique()),
        "txn_count_per_card": _dist(card_txn_counts),
        "amount_median_per_card": _dist(card_amount_median),
        "amount_mean_per_card": _dist(card_amount_mean),
        "amount_p90_per_card": _dist(card_amount_p90),
        "amount_p99_per_card": _dist(card_amount_p99),
        "amount_max_per_card": _dist(card_amount_max),
        "unique_merchant_per_card": _dist(card_unique_merchant),
        "unique_category_per_card": _dist(card_unique_cat),
        "unique_ch_country_per_card": _dist(card_unique_ch_country),
        "unique_mc_country_per_card": _dist(card_unique_mc_country),
        "unique_channel_per_card": _dist(card_unique_channel),
        "unique_device_per_card": _dist(card_unique_device),
        "unique_ip_per_card": _dist(card_unique_ip),
    }
    profile["card_stats"] = card_stats

    # -----------------------------------------------------------------------
    # 0.3 Global amount distribution
    # -----------------------------------------------------------------------
    amounts = df["amount"].dropna()
    amount_global = {
        "min": float(amounts.min()),
        "max": float(amounts.max()),
        "mean": float(amounts.mean()),
        "median": float(amounts.median()),
        "p75": float(amounts.quantile(0.75)),
        "p90": float(amounts.quantile(0.90)),
        "p95": float(amounts.quantile(0.95)),
        "p99": float(amounts.quantile(0.99)),
        "p999": float(amounts.quantile(0.999)),
    }
    profile["amount_global"] = amount_global

    cat_amount = df.groupby("merchant_category")["amount"].agg(
        median="median", p90=lambda x: x.quantile(0.90),
        p99=lambda x: x.quantile(0.99), max="max"
    ).round(2).to_dict(orient="index")
    profile["amount_by_category"] = cat_amount

    merch_amount = df.groupby("merchant_name")["amount"].agg(
        median="median", p90=lambda x: x.quantile(0.90),
        max="max", count="count"
    ).round(2).to_dict(orient="index")
    profile["amount_by_merchant"] = merch_amount

    # -----------------------------------------------------------------------
    # 0.4 Merchant distributions
    # -----------------------------------------------------------------------
    cat_freq = df["merchant_category"].value_counts()
    cat_pct = (cat_freq / len(df) * 100).round(2)
    profile["merchant_category_freq"] = {
        k: {"count": int(cat_freq[k]), "pct": float(cat_pct[k])} for k in cat_freq.index
    }

    top20_merchants = df["merchant_name"].value_counts().head(20)
    profile["top20_merchants"] = top20_merchants.to_dict()

    rare_merchants = df["merchant_name"].value_counts()
    rare_merchants = rare_merchants[rare_merchants < 3].to_dict()
    profile["rare_merchants"] = rare_merchants

    # -----------------------------------------------------------------------
    # 0.5 Channel distribution
    # -----------------------------------------------------------------------
    profile["channel_freq"] = df["channel"].value_counts().to_dict()

    # -----------------------------------------------------------------------
    # 0.6 Country analysis
    # -----------------------------------------------------------------------
    profile["cardholder_country_freq"] = df["cardholder_country"].value_counts().to_dict()
    profile["merchant_country_freq"] = df["merchant_country"].value_counts().to_dict()

    country_pairs = df.groupby(["cardholder_country", "merchant_country"]).size()
    profile["country_pair_freq"] = {f"{ch}->{mc}": int(v) for (ch, mc), v in country_pairs.items()}

    cross_country_cards = df[df["cardholder_country"] != df["merchant_country"]]["card_id"].nunique()
    profile["cross_country_cards"] = int(cross_country_cards)

    # -----------------------------------------------------------------------
    # 0.7 Device and IP reuse
    # -----------------------------------------------------------------------
    online_df = df[df["channel"] == "online"].copy()

    dev_card_counts = online_df.groupby("device_id")["card_id"].nunique()
    profile["device_card_counts"] = [int(v) for v in dev_card_counts.tolist()]
    profile["device_unique_card_counts"] = {
        "total_unique_devices": int(dev_card_counts.shape[0]),
        "devices_with_gt1_cards": int((dev_card_counts > 1).sum()),
        "devices_with_gt3_cards": int((dev_card_counts > 3).sum()),
        "top_devices": dev_card_counts[dev_card_counts > 1].sort_values(ascending=False).head(20).to_dict(),
    }

    ip_card_counts = online_df.groupby("ip_address")["card_id"].nunique()
    profile["ip_card_counts"] = [int(v) for v in ip_card_counts.tolist()]
    profile["ip_unique_card_counts"] = {
        "total_unique_ips": int(ip_card_counts.shape[0]),
        "ips_with_gt1_cards": int((ip_card_counts > 1).sum()),
        "ips_with_gt3_cards": int((ip_card_counts > 3).sum()),
        "top_ips": ip_card_counts[ip_card_counts > 1].sort_values(ascending=False).head(20).to_dict(),
    }

    # -----------------------------------------------------------------------
    # 0.8 Velocity analysis
    # -----------------------------------------------------------------------
    # Per-card: max transactions in 1-hour window
    card_max_1h = {}
    for card_id, grp in df.groupby("card_id"):
        times = sorted(grp["timestamp"].dropna().tolist())
        card_max_1h[card_id] = rolling_window_max(times, 3600)

    card_max_1h_series = pd.Series(card_max_1h)
    profile["card_1h_max_velocities"] = [int(v) for v in card_max_1h_series.tolist()]
    profile["card_velocity_1h"] = {
        "max": int(card_max_1h_series.max()),
        "p95": float(card_max_1h_series.quantile(0.95)),
        "p99": float(card_max_1h_series.quantile(0.99)),
        "mean": float(card_max_1h_series.mean()),
        "top10": card_max_1h_series.sort_values(ascending=False).head(10).to_dict(),
    }

    # Per-card 24h
    card_max_24h = {}
    for card_id, grp in df.groupby("card_id"):
        times = sorted(grp["timestamp"].dropna().tolist())
        card_max_24h[card_id] = rolling_window_max(times, 86400)
    card_max_24h_series = pd.Series(card_max_24h)
    profile["card_velocity_24h"] = {
        "max": int(card_max_24h_series.max()),
        "p95": float(card_max_24h_series.quantile(0.95)),
        "p99": float(card_max_24h_series.quantile(0.99)),
        "mean": float(card_max_24h_series.mean()),
    }

    # Per-device 1h
    if not online_df.empty:
        dev_max_1h = {}
        for dev_id, grp in online_df.groupby("device_id"):
            times = sorted(grp["timestamp"].dropna().tolist())
            dev_max_1h[str(dev_id)] = rolling_window_max(times, 3600)
        dev_max_1h_series = pd.Series(dev_max_1h)
        profile["device_card_counts_1h"] = [int(v) for v in dev_max_1h_series.tolist()]
        profile["device_velocity_1h"] = {
            "max": int(dev_max_1h_series.max()),
            "p95": float(dev_max_1h_series.quantile(0.95)),
            "p99": float(dev_max_1h_series.quantile(0.99)),
        }
    else:
        profile["device_card_counts_1h"] = []
        profile["device_velocity_1h"] = {"max": 0, "p95": 0, "p99": 0}

    # Per-IP 1h
    if not online_df.empty:
        ip_max_1h = {}
        for ip_addr, grp in online_df.groupby("ip_address"):
            times = sorted(grp["timestamp"].dropna().tolist())
            ip_max_1h[str(ip_addr)] = rolling_window_max(times, 3600)
        ip_max_1h_series = pd.Series(ip_max_1h)
        profile["ip_velocity_1h"] = {
            "max": int(ip_max_1h_series.max()),
            "p95": float(ip_max_1h_series.quantile(0.95)),
            "p99": float(ip_max_1h_series.quantile(0.99)),
        }
    else:
        profile["ip_velocity_1h"] = {"max": 0, "p95": 0, "p99": 0}

    # -----------------------------------------------------------------------
    # 0.9 Merchant burst detection
    # -----------------------------------------------------------------------
    merch_burst = {}
    for merch, grp in df.groupby("merchant_name"):
        grp_sorted = grp.sort_values("timestamp")
        times = grp_sorted["timestamp"].tolist()
        cards = grp_sorted["card_id"].tolist()
        if len(times) == 0:
            merch_burst[merch] = 0
            continue
        max_unique = 0
        left = 0
        seen_cards = {}
        for right in range(len(times)):
            t_right = times[right].timestamp()
            c_right = cards[right]
            seen_cards[c_right] = seen_cards.get(c_right, 0) + 1
            while times[right].timestamp() - times[left].timestamp() > 86400:
                c_left = cards[left]
                seen_cards[c_left] -= 1
                if seen_cards[c_left] == 0:
                    del seen_cards[c_left]
                left += 1
            max_unique = max(max_unique, len(seen_cards))
        merch_burst[merch] = max_unique

    merch_burst_series = pd.Series(merch_burst)
    profile["merchant_24h_bursts"] = [int(v) for v in merch_burst_series.tolist()]
    top10_burst = merch_burst_series.sort_values(ascending=False).head(10)
    profile["merchant_burst_24h"] = {
        "max": int(merch_burst_series.max()),
        "p95": float(merch_burst_series.quantile(0.95)),
        "p99": float(merch_burst_series.quantile(0.99)),
        "top10": top10_burst.to_dict(),
    }

    # Temporal concentration: unique cards in ±30 minutes around each txn.
    ts_df = df.sort_values("timestamp").reset_index(drop=True)
    times = ts_df["timestamp"].tolist()
    cards = ts_df["card_id"].tolist()
    left = 0
    right = 0
    n = len(ts_df)
    temporal_counts = []
    for i in range(n):
        t = times[i]
        while left < n and (t - times[left]).total_seconds() > 1800:
            left += 1
        while right + 1 < n and (times[right + 1] - t).total_seconds() <= 1800:
            right += 1
        window_cards = set(cards[left : right + 1])
        temporal_counts.append(len(window_cards))
    profile["temporal_30min_card_counts"] = temporal_counts

    # -----------------------------------------------------------------------
    # 0.10 Write docs/data_profile.md
    # -----------------------------------------------------------------------
    _write_markdown(profile, DOCS_DIR / "data_profile.md")

    if verbose:
        _print_summary(profile)

    return profile


# ---------------------------------------------------------------------------
# Markdown writer
# ---------------------------------------------------------------------------

def _write_markdown(p: dict, path: Path):
    lines = ["# Data Profile\n\n_Auto-generated by profiler.py_\n"]

    b = p["basics"]
    lines += [
        "## 0.1 Dataset Basics\n",
        f"- **Rows:** {b['row_count']}",
        f"- **Columns:** {', '.join(b['columns'])}",
        f"- **Date range:** {b['date_min']} → {b['date_max']} ({b['date_span_days']} days)",
        "\n**Null counts:**\n",
        "| Column | Nulls |",
        "|--------|-------|",
    ]
    for col, n in b["null_counts"].items():
        lines.append(f"| {col} | {n} |")

    mv = b["missingness_violations"]
    lines += [
        "\n**Missingness violations:**\n",
        f"- Non-online rows with device_id: {mv['non_online_has_device_id']}",
        f"- Online rows missing device_id: {mv['online_missing_device_id']}",
        f"- Non-online rows with ip_address: {mv['non_online_has_ip_address']}",
        f"- Online rows missing ip_address: {mv['online_missing_ip_address']}",
    ]

    cs = p["card_stats"]
    lines += ["\n## 0.2 Card-Level Distributions\n",
              f"- **Unique cards:** {cs['unique_card_count']}\n",
              "| Metric | min | max | median | mean | p25 | p75 |",
              "|--------|-----|-----|--------|------|-----|-----|"]
    for k, v in cs.items():
        if k == "unique_card_count":
            continue
        label = k.replace("_", " ")
        lines.append(f"| {label} | {v['min']:.2f} | {v['max']:.2f} | {v['median']:.2f} | {v['mean']:.2f} | {v['p25']:.2f} | {v['p75']:.2f} |")

    ag = p["amount_global"]
    lines += [
        "\n## 0.3 Global Amount Distribution\n",
        f"min={ag['min']:.2f}  max={ag['max']:.2f}  mean={ag['mean']:.2f}  "
        f"median={ag['median']:.2f}  p75={ag['p75']:.2f}  p90={ag['p90']:.2f}  "
        f"p95={ag['p95']:.2f}  p99={ag['p99']:.2f}  p99.9={ag['p999']:.2f}\n",
        "\n**Amount by category:**\n",
        "| Category | median | p90 | p99 | max |",
        "|----------|--------|-----|-----|-----|",
    ]
    for cat, v in sorted(p["amount_by_category"].items()):
        lines.append(f"| {cat} | {v['median']:.2f} | {v['p90']:.2f} | {v['p99']:.2f} | {v['max']:.2f} |")

    lines += ["\n## 0.4 Merchant Category Frequency\n",
              "| Category | count | pct% |",
              "|----------|-------|------|"]
    for k, v in sorted(p["merchant_category_freq"].items(), key=lambda x: -x[1]["count"]):
        lines.append(f"| {k} | {v['count']} | {v['pct']:.1f} |")

    lines += ["\n## 0.5 Channel Distribution\n",
              "| Channel | count |", "|---------|-------|"]
    for k, v in sorted(p["channel_freq"].items(), key=lambda x: -x[1]):
        lines.append(f"| {k} | {v} |")

    lines += ["\n## 0.6 Country Analysis\n",
              f"- Cards with cross-country transactions: {p['cross_country_cards']}\n",
              "**Cardholder country:**\n",
              "| Country | count |", "|---------|-------|"]
    for k, v in sorted(p["cardholder_country_freq"].items(), key=lambda x: -x[1]):
        lines.append(f"| {k} | {v} |")
    lines += ["\n**Merchant country:**\n", "| Country | count |", "|---------|-------|"]
    for k, v in sorted(p["merchant_country_freq"].items(), key=lambda x: -x[1]):
        lines.append(f"| {k} | {v} |")
    lines += ["\n**Country pairs (top 15):**\n", "| Pair | count |", "|------|-------|"]
    for k, v in sorted(p["country_pair_freq"].items(), key=lambda x: -x[1])[:15]:
        lines.append(f"| {k} | {v} |")

    dc = p["device_unique_card_counts"]
    ic = p["ip_unique_card_counts"]
    lines += [
        "\n## 0.7 Device & IP Reuse\n",
        f"- Unique devices (online): {dc['total_unique_devices']}",
        f"- Devices shared by >1 card: {dc['devices_with_gt1_cards']}",
        f"- Devices shared by >3 cards: {dc['devices_with_gt3_cards']}",
        f"- Unique IPs (online): {ic['total_unique_ips']}",
        f"- IPs shared by >1 card: {ic['ips_with_gt1_cards']}",
        f"- IPs shared by >3 cards: {ic['ips_with_gt3_cards']}",
        "\n**Top shared devices:**\n", "| device_id | unique cards |", "|-----------|--------------|",
    ]
    for k, v in list(dc["top_devices"].items())[:10]:
        lines.append(f"| {k} | {v} |")
    lines += ["\n**Top shared IPs:**\n", "| ip_address | unique cards |", "|------------|--------------|"]
    for k, v in list(ic["top_ips"].items())[:10]:
        lines.append(f"| {k} | {v} |")

    cv = p["card_velocity_1h"]
    dv = p["device_velocity_1h"]
    iv = p["ip_velocity_1h"]
    cv24 = p["card_velocity_24h"]
    lines += [
        "\n## 0.8 Velocity Analysis\n",
        f"**Card 1h window:** max={cv['max']}  p95={cv['p95']:.2f}  p99={cv['p99']:.2f}  mean={cv['mean']:.2f}",
        f"**Card 24h window:** max={cv24['max']}  p95={cv24['p95']:.2f}  p99={cv24['p99']:.2f}",
        f"**Device 1h window:** max={dv['max']}  p95={dv['p95']:.2f}  p99={dv['p99']:.2f}",
        f"**IP 1h window:** max={iv['max']}  p95={iv['p95']:.2f}  p99={iv['p99']:.2f}",
        "\n**Top 10 cards by max hourly count:**\n",
        "| card_id | max 1h txns |", "|---------|-------------|",
    ]
    for k, v in list(cv["top10"].items())[:10]:
        lines.append(f"| {k} | {v} |")

    mb = p["merchant_burst_24h"]
    lines += [
        "\n## 0.9 Merchant Burst (24h)\n",
        f"max={mb['max']}  p95={mb['p95']:.2f}  p99={mb['p99']:.2f}\n",
        "**Top 10 merchants by 24h unique card burst:**\n",
        "| merchant_name | max unique cards/24h |", "|---------------|---------------------|",
    ]
    for k, v in list(mb["top10"].items())[:10]:
        lines.append(f"| {k} | {v} |")

    path.write_text("\n".join(lines))
    print(f"[profiler] Wrote {path}")


# ---------------------------------------------------------------------------
# Condensed stdout summary
# ---------------------------------------------------------------------------

def _print_summary(p: dict):
    b = p["basics"]
    ag = p["amount_global"]
    cv = p["card_velocity_1h"]
    dc = p["device_unique_card_counts"]
    ic = p["ip_unique_card_counts"]
    mb = p["merchant_burst_24h"]

    print("\n" + "=" * 60)
    print("  FRAUD HUNTER — DATA PROFILE SUMMARY")
    print("=" * 60)
    print(f"  Rows: {b['row_count']}  |  Cards: {p['card_stats']['unique_card_count']}")
    print(f"  Date: {b['date_min'][:10]} → {b['date_max'][:10]}  ({b['date_span_days']} days)")
    print(f"  Amount  min={ag['min']:.0f}  median={ag['median']:.0f}  p90={ag['p90']:.0f}  p99={ag['p99']:.0f}  max={ag['max']:.0f}")
    print(f"  Card 1h velocity  p95={cv['p95']:.1f}  p99={cv['p99']:.1f}  max={cv['max']}")
    print(f"  Shared devices (>1 card): {dc['devices_with_gt1_cards']}  (>3 cards): {dc['devices_with_gt3_cards']}")
    print(f"  Shared IPs    (>1 card): {ic['ips_with_gt1_cards']}  (>3 cards): {ic['ips_with_gt3_cards']}")
    print(f"  Merchant burst 24h  max={mb['max']}  p95={mb['p95']:.1f}  p99={mb['p99']:.1f}")
    print("=" * 60 + "\n")


if __name__ == "__main__":
    csv_path = sys.argv[1] if len(sys.argv) > 1 else "transactions.csv"
    run_profiler(csv_path)
