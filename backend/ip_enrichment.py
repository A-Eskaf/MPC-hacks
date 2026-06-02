"""IP intelligence enrichment for Fraud Hunter.

Provides geolocation and VPN/proxy/datacenter context for reviewer use.
This is a CONTEXT LAYER ONLY — it does NOT affect fraud scores.

Uses ip-api.com free batch API (no API key required, HTTP only).
Rate limit: 15 batch requests/min, 100 IPs per batch.
"""

from __future__ import annotations

import json
import time
from typing import Any
from urllib.request import Request, urlopen
from urllib.error import URLError

BATCH_URL = "http://ip-api.com/batch"
FIELDS = "status,country,countryCode,regionName,city,lat,lon,isp,org,proxy,hosting,mobile,query"
BATCH_SIZE = 100
BATCH_DELAY = 4.5  # seconds between batches (stay under 15 req/min)


def _batch_lookup(ips: list[str]) -> list[dict[str, Any]]:
    """POST a batch of IPs to ip-api.com and return results."""
    payload = json.dumps([{"query": ip, "fields": FIELDS} for ip in ips]).encode()
    req = Request(
        f"{BATCH_URL}?fields={FIELDS}",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode())
    except (URLError, TimeoutError, json.JSONDecodeError) as e:
        print(f"[ip_enrichment] Batch lookup failed: {e}")
        return []


def enrich_ips(ips: list[str]) -> dict[str, dict[str, Any]]:
    """Look up geolocation + VPN/proxy/hosting for a list of IPs.

    Returns a dict mapping IP -> enrichment data:
    {
        "country": "Canada",
        "countryCode": "CA",
        "regionName": "Quebec",
        "city": "Montreal",
        "lat": 45.5,
        "lon": -73.56,
        "isp": "Bell Canada",
        "org": "Bell Canada",
        "is_vpn": False,
        "is_proxy": False,
        "is_datacenter": False,
        "is_mobile": False,
        "ip_risk_type": "residential",  # residential | mobile | datacenter | vpn/proxy
    }
    """
    unique_ips = sorted(set(ip for ip in ips if ip and str(ip) != "nan"))
    if not unique_ips:
        return {}

    print(f"[ip_enrichment] Looking up {len(unique_ips)} unique IPs...")

    results: dict[str, dict[str, Any]] = {}
    batches = [unique_ips[i:i + BATCH_SIZE] for i in range(0, len(unique_ips), BATCH_SIZE)]

    for i, batch in enumerate(batches):
        if i > 0:
            time.sleep(BATCH_DELAY)

        raw = _batch_lookup(batch)
        for entry in raw:
            if entry.get("status") != "success":
                continue

            ip = entry["query"]
            is_vpn = bool(entry.get("proxy", False))
            is_datacenter = bool(entry.get("hosting", False))
            is_mobile = bool(entry.get("mobile", False))

            # Classify IP type for reviewer context
            if is_vpn:
                ip_risk_type = "vpn/proxy"
            elif is_datacenter:
                ip_risk_type = "datacenter"
            elif is_mobile:
                ip_risk_type = "mobile"
            else:
                ip_risk_type = "residential"

            results[ip] = {
                "country": entry.get("country", ""),
                "countryCode": entry.get("countryCode", ""),
                "regionName": entry.get("regionName", ""),
                "city": entry.get("city", ""),
                "lat": entry.get("lat"),
                "lon": entry.get("lon"),
                "isp": entry.get("isp", ""),
                "org": entry.get("org", ""),
                "is_vpn": is_vpn,
                "is_proxy": is_vpn,  # ip-api uses "proxy" for both VPN and proxy
                "is_datacenter": is_datacenter,
                "is_mobile": is_mobile,
                "ip_risk_type": ip_risk_type,
            }

        resolved = sum(1 for ip in batch if ip in results)
        print(f"[ip_enrichment] Batch {i + 1}/{len(batches)}: {resolved}/{len(batch)} resolved")

    # Summary
    types = {"residential": 0, "mobile": 0, "datacenter": 0, "vpn/proxy": 0}
    for info in results.values():
        t = info.get("ip_risk_type", "residential")
        types[t] = types.get(t, 0) + 1

    print(f"[ip_enrichment] Done. {len(results)}/{len(unique_ips)} resolved. "
          f"Types: {types}")

    return results


def build_card_ip_profile(
    transactions: list[dict[str, Any]],
    ip_data: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Build per-card IP usage profile for reviewer context.

    Returns dict mapping card_id -> {
        "total_online_txns": int,
        "vpn_count": int,
        "datacenter_count": int,
        "unique_countries": [...],
        "typically_uses_vpn": bool,
    }
    """
    card_profiles: dict[str, dict[str, Any]] = {}

    for tx in transactions:
        if tx.get("channel") != "online":
            continue
        ip = tx.get("ip_address")
        if not ip or str(ip) == "nan":
            continue

        card_id = str(tx["card_id"])
        info = ip_data.get(str(ip), {})

        profile = card_profiles.setdefault(card_id, {
            "total_online_txns": 0,
            "vpn_count": 0,
            "datacenter_count": 0,
            "countries": set(),
        })

        profile["total_online_txns"] += 1
        if info.get("is_vpn"):
            profile["vpn_count"] += 1
        if info.get("is_datacenter"):
            profile["datacenter_count"] += 1
        if info.get("countryCode"):
            profile["countries"].add(info["countryCode"])

    # Finalize
    result = {}
    for card_id, p in card_profiles.items():
        total = p["total_online_txns"]
        vpn_count = p["vpn_count"]
        result[card_id] = {
            "total_online_txns": total,
            "vpn_count": vpn_count,
            "datacenter_count": p["datacenter_count"],
            "unique_countries": sorted(p["countries"]),
            "typically_uses_vpn": vpn_count > total * 0.5 if total >= 3 else False,
        }

    return result
