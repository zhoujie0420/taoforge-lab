#!/usr/bin/env python3
"""
TaoForge Lab — Python 3 Stdlib Yuma Consensus Simulator, CLI & Benchmark Suite.
Matches src/yuma-engine.mjs math and deterministic PRNG bit-for-bit.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from typing import Any, Callable, Dict, List, Optional, Sequence

ENGINE_VERSION = "1.0.0"

PRESET_DEFINITIONS: Dict[str, Dict[str, Any]] = {
    "healthy": {
        "id": "healthy",
        "label": "Healthy Subnet",
        "description": (
            "Independent validators with balanced stake distribution, organic miner "
            "quality tiers, and nominal kappa=0.50 clipping."
        ),
        "defaultKappa": 0.5,
        "defaultAlpha": 0.12,
        "defaultCabalStake": 0.0,
        "defaultEpochs": 12,
    },
    "weight_copy": {
        "id": "weight_copy",
        "label": "Weight-Copying Cabal",
        "description": (
            "Free-riding validators clone the top honest validator's weight vector "
            "to harvest dividends without independent inference."
        ),
        "defaultKappa": 0.5,
        "defaultAlpha": 0.12,
        "defaultCabalStake": 0.36,
        "defaultEpochs": 12,
    },
    "sybil_flood": {
        "id": "sybil_flood",
        "label": "Sybil Flood Attack",
        "description": (
            "Colluding stake targets low-utility Sybil miner UIDs. Yuma clipping "
            "suppresses Sybils when cabalStake < kappa."
        ),
        "defaultKappa": 0.5,
        "defaultAlpha": 0.12,
        "defaultCabalStake": 0.35,
        "defaultEpochs": 12,
    },
    "validator_dropout": {
        "id": "validator_dropout",
        "label": "Validator Dropout",
        "description": (
            "Three validators go offline at epoch 2, slashing active stake "
            "participation and eroding miner consensus trust."
        ),
        "defaultKappa": 0.5,
        "defaultAlpha": 0.12,
        "defaultCabalStake": 0.37,
        "defaultEpochs": 12,
    },
    "low_kappa": {
        "id": "low_kappa",
        "label": "Low-Kappa Vulnerability",
        "description": (
            "Dangerously low consensus threshold (kappa=0.18) lets a minority stake "
            "dictate clipping bounds for outlier miners."
        ),
        "defaultKappa": 0.18,
        "defaultAlpha": 0.12,
        "defaultCabalStake": 0.24,
        "defaultEpochs": 12,
    },
}

VALIDATOR_NAMES = [
    "V0 AlphaVal",
    "V1 TaoCore",
    "V2 Foundry",
    "V3 Nexus",
    "V4 Sentinel",
    "V5 Vertex",
    "V6 Drift",
    "V7 Pulse",
]


def clamp(value: float, min_val: float, max_val: float) -> float:
    return min(max_val, max(min_val, value))


def _imul(a: int, b: int) -> int:
    """32-bit signed integer multiplication matching JS Math.imul."""
    a &= 0xFFFFFFFF
    b &= 0xFFFFFFFF
    res = (a * b) & 0xFFFFFFFF
    return res - 0x100000000 if (res & 0x80000000) else res


def create_rng(seed: int = 42) -> Callable[[], float]:
    """Deterministic 32-bit Mulberry32 PRNG matching JS createRng bit-for-bit."""
    a = (int(seed) & 0xFFFFFFFF) or 1

    def next_val() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = _imul(a ^ (a >> 15), 1 | a) & 0xFFFFFFFF
        t = ((t + _imul(t ^ (t >> 7), 61 | t)) ^ t) & 0xFFFFFFFF
        out = (t ^ (t >> 14)) & 0xFFFFFFFF
        return out / 4294967296.0

    return next_val


def normalize_vector(vec: Sequence[float]) -> List[float]:
    clean = [float(v) if (math.isfinite(v) and v > 0) else 0.0 for v in vec]
    total = sum(clean)
    if total <= 0.0:
        return [0.0 for _ in clean]
    return [v / total for v in clean]


def normalize_stakes(stakes: Sequence[float]) -> List[float]:
    n = len(stakes)
    if n == 0:
        return []
    norm = normalize_vector(stakes)
    if sum(norm) <= 0.0:
        return [1.0 / n for _ in range(n)]
    return norm


def normalize_weight_matrix(weights: Sequence[Sequence[float]]) -> List[Dict[str, Any]]:
    result = []
    for row in weights:
        clean = [float(v) if (math.isfinite(v) and v > 0) else 0.0 for v in row]
        total = sum(clean)
        if total <= 1e-15:
            result.append({"row": [0.0 for _ in clean], "active": False})
        else:
            result.append({"row": [v / total for v in clean], "active": True})
    return result


def cosine_similarity(vec_a: Sequence[float], vec_b: Sequence[float]) -> float:
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for a, b in zip(vec_a, vec_b):
        dot += a * b
        norm_a += a * a
        norm_b += b * b
    if norm_a <= 1e-18 or norm_b <= 1e-18:
        return 0.0
    return clamp(dot / (math.sqrt(norm_a) * math.sqrt(norm_b)), 0.0, 1.0)


def compute_gini(values: Sequence[float]) -> float:
    n = len(values)
    if n == 0:
        return 0.0
    clean = [float(v) if (math.isfinite(v) and v > 0) else 0.0 for v in values]
    total = sum(clean)
    if total <= 1e-15:
        return 0.0
    sorted_vals = sorted(clean)
    weighted_sum = sum((2 * (i + 1) - n - 1) * val for i, val in enumerate(sorted_vals))
    return clamp(weighted_sum / (n * total), 0.0, 1.0)


def compute_hhi(shares: Sequence[float]) -> Dict[str, float]:
    n = len(shares)
    if n == 0:
        return {"hhi": 0.0, "normalized": 0.0}
    norm = normalize_stakes(shares)
    hhi = sum(s * s for s in norm)
    if n == 1:
        return {"hhi": 1.0, "normalized": 1.0}
    min_hhi = 1.0 / n
    normalized = clamp((hhi - min_hhi) / (1.0 - min_hhi), 0.0, 1.0)
    return {"hhi": hhi, "normalized": normalized}


def compute_weighted_median_clip(
    stakes: Sequence[float], column_weights: Sequence[float], kappa: float
) -> float:
    pairs = sorted(
        ((column_weights[idx] if idx < len(column_weights) else 0.0, s) for idx, s in enumerate(stakes)),
        key=lambda item: item[0],
        reverse=True,
    )
    cum_stake = 0.0
    i = 0
    while i < len(pairs):
        w = pairs[i][0]
        while i < len(pairs) and pairs[i][0] == w:
            cum_stake += pairs[i][1]
            i += 1
        if cum_stake + 1e-12 >= kappa:
            return w
    return pairs[-1][0] if pairs else 0.0


def run_yuma_epoch(
    stakes: Sequence[float],
    weights: Sequence[Sequence[float]],
    prev_bonds: Optional[List[List[float]]] = None,
    kappa: float = 0.5,
    alpha: float = 0.1,
    copy_threshold: float = 0.985,
    validator_meta: Optional[List[Dict[str, Any]]] = None,
    miner_meta: Optional[List[Dict[str, Any]]] = None,
    epoch: int = 0,
) -> Dict[str, Any]:
    v_count = len(stakes)
    m_count = len(weights[0]) if v_count > 0 and weights else 0
    safe_kappa = clamp(float(kappa), 0.01, 1.0)
    safe_alpha = clamp(float(alpha), 0.01, 1.0)

    s_vec = normalize_stakes(stakes)
    norm_rows = normalize_weight_matrix(weights)
    w_mat = [entry["row"] for entry in norm_rows]
    active_validators = [entry["active"] for entry in norm_rows]

    active_stake = 0.0
    dropout_validators: List[int] = []
    for i in range(v_count):
        if active_validators[i]:
            active_stake += s_vec[i]
        else:
            dropout_validators.append(i)

    # Step 1: Weighted median clipping C_j
    consensus = [
        compute_weighted_median_clip(s_vec, [w_mat[i][j] for i in range(v_count)], safe_kappa)
        for j in range(m_count)
    ]

    # Step 2: Clipped weights
    clipped_weights = [
        [min(w_mat[i][j], consensus[j]) for j in range(m_count)]
        for i in range(v_count)
    ]

    # Step 3: Ranks and miner trust
    ranks = [0.0] * m_count
    raw_support = [0.0] * m_count
    trust = [0.0] * m_count
    for j in range(m_count):
        r = 0.0
        raw = 0.0
        t = 0.0
        for i in range(v_count):
            r += s_vec[i] * clipped_weights[i][j]
            raw += s_vec[i] * w_mat[i][j]
            if w_mat[i][j] > 1e-3:
                t += s_vec[i]
        ranks[j] = r
        raw_support[j] = raw
        trust[j] = clamp(t, 0.0, 1.0)

    # Step 4: Miner incentives
    rank_sum = sum(ranks)
    incentives = [r / rank_sum for r in ranks] if rank_sum > 1e-15 else [0.0] * m_count

    # Step 5: EMA bonds
    bonds = [
        [
            safe_alpha * clipped_weights[i][j]
            + (1.0 - safe_alpha) * (prev_bonds[i][j] if prev_bonds is not None else 0.0)
            for j in range(m_count)
        ]
        for i in range(v_count)
    ]

    # Step 6: Validator dividends
    raw_dividends = [
        sum(bonds[i][j] * incentives[j] for j in range(m_count))
        for i in range(v_count)
    ]
    div_sum = sum(raw_dividends)
    dividends = [d / div_sum for d in raw_dividends] if div_sum > 1e-15 else [0.0] * v_count

    # Step 7: Diagnostics
    gini = compute_gini(incentives)
    stake_hhi = compute_hhi(s_vec)
    dividend_hhi = compute_hhi(dividends)

    cloned_pairs: List[Dict[str, Any]] = []
    flagged_set = set()
    copier_set = set()
    max_cos = 0.0
    pair_count = 0
    cos_sum = 0.0

    for a in range(v_count):
        if not active_validators[a]:
            continue
        for b in range(a + 1, v_count):
            if not active_validators[b]:
                continue
            sim = cosine_similarity(w_mat[a], w_mat[b])
            cos_sum += sim
            pair_count += 1
            if sim > max_cos:
                max_cos = sim
            if sim >= copy_threshold:
                cloned_pairs.append({"v1": a, "v2": b, "similarity": round(sim, 6)})
                flagged_set.add(a)
                flagged_set.add(b)
                copier = b if s_vec[b] <= s_vec[a] else a
                copier_set.add(copier)

    mean_cos = cos_sum / pair_count if pair_count > 0 else 0.0
    copying_stake_fraction = sum(s_vec[idx] for idx in copier_set)

    total_raw_sw = 0.0
    total_clip_diff = 0.0
    for i in range(v_count):
        for j in range(m_count):
            total_raw_sw += s_vec[i] * w_mat[i][j]
            total_clip_diff += s_vec[i] * (w_mat[i][j] - clipped_weights[i][j])
    clipped_fraction = total_clip_diff / total_raw_sw if total_raw_sw > 1e-15 else 0.0

    sybil_emission_share = 0.0
    low_trust_emission_share = 0.0
    for j in range(m_count):
        is_sybil = miner_meta is not None and miner_meta[j].get("role") == "sybil"
        if is_sybil:
            sybil_emission_share += incentives[j]
        if trust[j] + 1e-12 < max(0.4, safe_kappa):
            low_trust_emission_share += incentives[j]

    dropout_stake = clamp(1.0 - active_stake, 0.0, 1.0)
    kappa_penalty = (0.35 - safe_kappa) * 120.0 if safe_kappa < 0.35 else 0.0
    sybil_resilience = round(
        clamp(
            100.0
            - sybil_emission_share * 110.0
            - low_trust_emission_share * 55.0
            - kappa_penalty
            - copying_stake_fraction * 45.0
            - dropout_stake * 55.0
            - clipped_fraction * 18.0,
            0.0,
            100.0,
        ),
        1,
    )

    health_score = 0.0
    if active_stake > 1e-9:
        gini_penalty = max(0.0, gini - 0.55) / 0.45
        raw_health = (
            active_stake * 25.0
            + (1.0 - stake_hhi["normalized"]) * 20.0
            + (1.0 - clamp(copying_stake_fraction * 2.0, 0.0, 1.0)) * 20.0
            + (sybil_resilience / 100.0) * 25.0
            + (1.0 - clamp(gini_penalty, 0.0, 1.0)) * 10.0
            - sybil_emission_share * 45.0
            - low_trust_emission_share * 25.0
            - dropout_stake * 30.0
            - ((0.35 - safe_kappa) * 90.0 if safe_kappa < 0.35 else 0.0)
            - (12.0 if cloned_pairs else 0.0)
        )
        health_score = round(clamp(raw_health, 0.0, 100.0), 1)

    health_band = (
        "HEALTHY" if health_score >= 75.0 else ("DEGRADED" if health_score >= 50.0 else "CRITICAL")
    )

    alerts: List[Dict[str, Any]] = []
    if cloned_pairs:
        alerts.append(
            {
                "code": "WEIGHT_COPY_DETECTED",
                "severity": "critical" if copying_stake_fraction >= 0.2 else "warn",
                "title": "Validator Weight-Copying Detected",
                "detail": (
                    f"{len(cloned_pairs)} validator pair(s) exhibit cosine similarity "
                    f">= {copy_threshold} (max {max_cos:.4f})."
                ),
                "metric": max_cos,
            }
        )
    if dropout_validators:
        alerts.append(
            {
                "code": "VALIDATOR_DROPOUT",
                "severity": "critical" if dropout_stake >= 0.25 else "warn",
                "title": "Active Validator Dropout",
                "detail": (
                    f"{len(dropout_validators)} validator(s) offline "
                    f"({dropout_stake * 100:.1f}% stake inactive)."
                ),
                "metric": dropout_stake,
            }
        )
    if safe_kappa < 0.35:
        alerts.append(
            {
                "code": "LOW_KAPPA_RISK",
                "severity": "critical" if safe_kappa < 0.25 else "warn",
                "title": "Low Consensus Clipping Threshold",
                "detail": (
                    f"kappa={safe_kappa:.2f} allows minority stake (<35%) to set upper "
                    "clipping bounds C_j."
                ),
                "metric": safe_kappa,
            }
        )
    if sybil_emission_share > 0.05 or low_trust_emission_share > 0.12:
        alerts.append(
            {
                "code": "SYBIL_LEAKAGE",
                "severity": (
                    "critical"
                    if (sybil_emission_share > 0.15 or low_trust_emission_share > 0.25)
                    else "warn"
                ),
                "title": "Emission Leakage to Low-Consensus / Sybil Miners",
                "detail": (
                    f"Sybil share {sybil_emission_share * 100:.1f}%, "
                    f"low-trust share {low_trust_emission_share * 100:.1f}%."
                ),
                "metric": max(sybil_emission_share, low_trust_emission_share),
            }
        )
    if clipped_fraction > 0.25:
        alerts.append(
            {
                "code": "HIGH_CLIPPING_PRESSURE",
                "severity": "warn" if clipped_fraction > 0.45 else "info",
                "title": "Elevated Yuma Clipping Pressure",
                "detail": (
                    f"{clipped_fraction * 100:.1f}% of stake-weighted submissions were "
                    "clipped by consensus bounds C_j."
                ),
                "metric": clipped_fraction,
            }
        )
    if stake_hhi["normalized"] > 0.25:
        alerts.append(
            {
                "code": "HIGH_CONCENTRATION",
                "severity": "critical" if stake_hhi["normalized"] > 0.45 else "warn",
                "title": "High Validator Stake Concentration",
                "detail": (
                    f"Normalized HHI is {stake_hhi['normalized']:.3f} "
                    f"(raw HHI {stake_hhi['hhi']:.3f})."
                ),
                "metric": stake_hhi["normalized"],
            }
        )
    if gini > 0.65:
        alerts.append(
            {
                "code": "EMISSION_SKEW",
                "severity": "critical" if gini > 0.78 else "warn",
                "title": "High Miner Emission Inequality",
                "detail": f"Miner emission Gini coefficient reached {gini:.3f}.",
                "metric": gini,
            }
        )

    v_meta = validator_meta or [
        {"uid": i, "name": f"V{i}", "role": "honest"} for i in range(v_count)
    ]
    m_meta = miner_meta or [
        {"uid": j, "name": f"M{j}", "role": "honest"} for j in range(m_count)
    ]

    return {
        "epoch": epoch,
        "params": {"kappa": safe_kappa, "alpha": safe_alpha},
        "stakes": s_vec,
        "weights": w_mat,
        "activeValidators": active_validators,
        "consensus": consensus,
        "clippedWeights": clipped_weights,
        "ranks": ranks,
        "trust": trust,
        "incentives": incentives,
        "bonds": bonds,
        "dividends": dividends,
        "validatorMeta": v_meta,
        "minerMeta": m_meta,
        "diagnostics": {
            "gini": round(gini, 6),
            "hhi": round(stake_hhi["hhi"], 6),
            "hhiNormalized": round(stake_hhi["normalized"], 6),
            "dividendHhi": round(dividend_hhi["hhi"], 6),
            "activeStake": round(active_stake, 6),
            "dropoutStake": round(dropout_stake, 6),
            "dropoutValidators": dropout_validators,
            "clonedPairs": cloned_pairs,
            "flaggedValidators": sorted(flagged_set),
            "suspectedCopiers": sorted(copier_set),
            "copyingStakeFraction": round(copying_stake_fraction, 6),
            "maxCosineSimilarity": round(max_cos, 6),
            "meanCosineSimilarity": round(mean_cos, 6),
            "clippedFraction": round(clipped_fraction, 6),
            "sybilEmissionShare": round(sybil_emission_share, 6),
            "lowTrustEmissionShare": round(low_trust_emission_share, 6),
            "sybilResilience": sybil_resilience,
            "healthIndex": health_score,
            "healthBand": health_band,
            "alerts": alerts,
        },
    }


def _build_base_qualities(miner_count: int, epoch: int, rng: Callable[[], float]) -> List[float]:
    base = []
    for j in range(miner_count):
        tier = max(0.18, 1.0 - 0.07 * j)
        wave = 1.0 + 0.08 * math.sin(epoch * 0.45 + j * 0.7)
        jitter = 0.96 + 0.08 * rng()
        base.append(tier * wave * jitter)
    return base


def _build_scenario_epoch_data(
    preset: str, epoch: int, cabal_stake: float, rng: Callable[[], float]
) -> Dict[str, Any]:
    v_count = 8
    m_count = 14 if preset == "sybil_flood" else 12

    validator_meta = [
        {"uid": i, "name": VALIDATOR_NAMES[i], "role": "honest"} for i in range(v_count)
    ]
    miner_meta = [
        {
            "uid": j,
            "name": f"M{j} Sybil" if (preset == "sybil_flood" and j >= 10) else f"M{j}",
            "role": "sybil" if (preset == "sybil_flood" and j >= 10) else "honest",
        }
        for j in range(m_count)
    ]

    safe_cabal = clamp(cabal_stake, 0.05, 0.85)
    if preset == "healthy":
        stakes = [0.18, 0.16, 0.15, 0.14, 0.12, 0.10, 0.09, 0.06]
    elif preset == "weight_copy":
        honest_shares = [0.28, 0.24, 0.20, 0.16, 0.12]
        cabal_shares = [0.38, 0.34, 0.28]
        stakes = [x * (1.0 - safe_cabal) for x in honest_shares] + [
            x * safe_cabal for x in cabal_shares
        ]
        for idx in (5, 6, 7):
            validator_meta[idx]["role"] = "copier"
    elif preset == "sybil_flood":
        honest_shares = [0.26, 0.23, 0.20, 0.17, 0.14]
        cabal_shares = [0.38, 0.34, 0.28]
        stakes = [x * (1.0 - safe_cabal) for x in honest_shares] + [
            x * safe_cabal for x in cabal_shares
        ]
        for idx in (5, 6, 7):
            validator_meta[idx]["role"] = "sybil_ally"
    elif preset == "validator_dropout":
        dropout_shares = [0.40, 0.34, 0.26]
        online_shares = [0.27, 0.24, 0.20, 0.16, 0.13]
        stakes = [
            online_shares[0] * (1.0 - safe_cabal),
            online_shares[1] * (1.0 - safe_cabal),
            dropout_shares[0] * safe_cabal,
            online_shares[2] * (1.0 - safe_cabal),
            dropout_shares[1] * safe_cabal,
            online_shares[3] * (1.0 - safe_cabal),
            dropout_shares[2] * safe_cabal,
            online_shares[4] * (1.0 - safe_cabal),
        ]
    elif preset == "low_kappa":
        cabal_shares = [0.55, 0.45]
        honest_shares = [0.22, 0.20, 0.18, 0.16, 0.13, 0.11]
        stakes = [x * (1.0 - safe_cabal) for x in honest_shares] + [
            x * safe_cabal for x in cabal_shares
        ]
        for idx in (6, 7):
            validator_meta[idx]["role"] = "outlier"
    else:
        raise ValueError(f"Unknown preset: {preset}")

    qualities = _build_base_qualities(m_count, epoch, rng)
    weights: List[List[float]] = []

    for i in range(v_count):
        row = [0.0] * m_count
        for j in range(m_count):
            specialty = 0.52 + 0.76 * (0.5 + 0.5 * math.sin((i + 1) * 1.9 + j * 1.3))
            noise = 0.45 + 1.1 * rng()
            row[j] = qualities[j] * specialty * noise

        if preset == "sybil_flood":
            if i < 5:
                for j in range(10, m_count):
                    row[j] = 0.0
            else:
                for j in range(10):
                    row[j] *= 0.03
                for j in range(10, m_count):
                    sybil_bias = 0.4 + 1.2 * (1.5 if (j - 10 == (i - 5) % 4) else rng())
                    row[j] = sybil_bias
        elif preset == "validator_dropout":
            if epoch >= 2 and i in (2, 4, 6):
                validator_meta[i]["role"] = "offline"
                for j in range(m_count):
                    row[j] = 0.0
        elif preset == "low_kappa":
            if i < 6:
                row[10] = 0.0
                row[11] = 0.0
            else:
                for j in range(10):
                    row[j] *= 0.04
                row[10] = 2.8 if i == 6 else 1.4
                row[11] = 1.3 if i == 6 else 2.9
        weights.append(row)

    if preset == "weight_copy":
        for copier in (5, 6, 7):
            for j in range(m_count):
                weights[copier][j] = weights[0][j] * (1.0 + (rng() - 0.5) * 0.004)

    return {
        "stakes": stakes,
        "weights": weights,
        "validatorMeta": validator_meta,
        "minerMeta": miner_meta,
    }


def simulate_scenario(
    preset: str = "healthy",
    epochs: Optional[int] = None,
    kappa: Optional[float] = None,
    alpha: Optional[float] = None,
    cabal_stake: Optional[float] = None,
    seed: int = 2026,
) -> Dict[str, Any]:
    if preset not in PRESET_DEFINITIONS:
        valid = ", ".join(PRESET_DEFINITIONS.keys())
        raise ValueError(f'Unsupported preset "{preset}". Valid presets: {valid}')

    preset_def = PRESET_DEFINITIONS[preset]
    safe_epochs = int(clamp(round(epochs if epochs is not None else preset_def["defaultEpochs"]), 1, 60))
    safe_kappa = clamp(float(kappa if kappa is not None else preset_def["defaultKappa"]), 0.05, 0.95)
    safe_alpha = clamp(float(alpha if alpha is not None else preset_def["defaultAlpha"]), 0.01, 0.9)
    safe_cabal = clamp(
        float(cabal_stake if cabal_stake is not None else preset_def["defaultCabalStake"]),
        0.0,
        0.85,
    )
    rng = create_rng(seed)

    prev_bonds: Optional[List[List[float]]] = None
    trajectory: List[Dict[str, Any]] = []

    for epoch in range(safe_epochs):
        data = _build_scenario_epoch_data(preset, epoch, safe_cabal, rng)
        epoch_res = run_yuma_epoch(
            stakes=data["stakes"],
            weights=data["weights"],
            prev_bonds=prev_bonds,
            kappa=safe_kappa,
            alpha=safe_alpha,
            validator_meta=data["validatorMeta"],
            miner_meta=data["minerMeta"],
            epoch=epoch,
        )
        prev_bonds = epoch_res["bonds"]
        trajectory.append(epoch_res)

    final_epoch = trajectory[-1]
    avg_health = round(
        sum(e["diagnostics"]["healthIndex"] for e in trajectory) / len(trajectory), 1
    )

    return {
        "engineVersion": ENGINE_VERSION,
        "preset": preset,
        "presetMeta": preset_def,
        "config": {
            "epochs": safe_epochs,
            "kappa": safe_kappa,
            "alpha": safe_alpha,
            "cabalStake": safe_cabal,
            "seed": seed,
        },
        "trajectory": trajectory,
        "finalEpoch": final_epoch,
        "summary": {
            "finalHealthIndex": final_epoch["diagnostics"]["healthIndex"],
            "averageHealthIndex": avg_health,
            "healthBand": final_epoch["diagnostics"]["healthBand"],
            "gini": final_epoch["diagnostics"]["gini"],
            "hhi": final_epoch["diagnostics"]["hhi"],
            "hhiNormalized": final_epoch["diagnostics"]["hhiNormalized"],
            "sybilResilience": final_epoch["diagnostics"]["sybilResilience"],
            "maxCosineSimilarity": final_epoch["diagnostics"]["maxCosineSimilarity"],
            "clonedPairCount": len(final_epoch["diagnostics"]["clonedPairs"]),
            "dropoutCount": len(final_epoch["diagnostics"]["dropoutValidators"]),
            "alertCount": len(final_epoch["diagnostics"]["alerts"]),
        },
    }


def export_audit_report(sim_result: Dict[str, Any], fmt: str = "markdown") -> str:
    fmt = fmt.lower()
    preset = sim_result["preset"]
    preset_meta = sim_result["presetMeta"]
    config = sim_result["config"]
    final_epoch = sim_result["finalEpoch"]
    summary = sim_result["summary"]
    trajectory = sim_result["trajectory"]
    diag = final_epoch["diagnostics"]

    top_miners = sorted(
        [
            {
                "uid": m["uid"],
                "name": m["name"],
                "role": m["role"],
                "incentive": final_epoch["incentives"][j],
                "consensus": final_epoch["consensus"][j],
                "trust": final_epoch["trust"][j],
            }
            for j, m in enumerate(final_epoch["minerMeta"])
        ],
        key=lambda item: item["incentive"],
        reverse=True,
    )

    validators = [
        {
            "uid": v["uid"],
            "name": v["name"],
            "role": v["role"],
            "stake": final_epoch["stakes"][i],
            "dividend": final_epoch["dividends"][i],
            "active": final_epoch["activeValidators"][i],
            "flaggedClone": i in diag["flaggedValidators"],
        }
        for i, v in enumerate(final_epoch["validatorMeta"])
    ]

    if fmt == "json":
        payload = {
            "reportType": "TaoForge Subnet Yuma Audit",
            "engineVersion": sim_result["engineVersion"],
            "preset": preset,
            "label": preset_meta["label"],
            "config": config,
            "summary": summary,
            "alerts": diag["alerts"],
            "clonedPairs": diag["clonedPairs"],
            "validators": validators,
            "topMiners": top_miners,
            "epochTrajectory": [
                {
                    "epoch": e["epoch"],
                    "healthIndex": e["diagnostics"]["healthIndex"],
                    "gini": e["diagnostics"]["gini"],
                    "sybilResilience": e["diagnostics"]["sybilResilience"],
                    "activeStake": e["diagnostics"]["activeStake"],
                    "maxCosineSimilarity": e["diagnostics"]["maxCosineSimilarity"],
                }
                for e in trajectory
            ],
        }
        return json.dumps(payload, indent=2)

    lines = [
        "# TaoForge Lab — Yuma Consensus Audit Report",
        "",
        f"- **Scenario**: {preset_meta['label']} (`{preset}`)",
        (
            f"- **Parameters**: `epochs={config['epochs']}`, `kappa={config['kappa']:.2f}`, "
            f"`alpha={config['alpha']:.2f}`, `cabalStake={config['cabalStake']:.2f}`, "
            f"`seed={config['seed']}`"
        ),
        f"- **Final Subnet Health Index**: **{summary['finalHealthIndex']} / 100** ({summary['healthBand']})",
        f"- **Average Trajectory Health**: {summary['averageHealthIndex']} / 100",
        f"- **Sybil Resilience Score**: {summary['sybilResilience']} / 100",
        f"- **Miner Emission Gini**: {summary['gini']:.4f}",
        f"- **Validator Stake HHI**: {summary['hhi']:.4f} (normalized: {summary['hhiNormalized']:.4f})",
        f"- **Max Validator Cosine Similarity**: {summary['maxCosineSimilarity']:.4f}",
        "",
        f"## Anomaly Alerts ({len(diag['alerts'])})",
        "",
    ]

    if not diag["alerts"]:
        lines.append("- None. Subnet consensus parameters and validator signals are nominal.")
    else:
        for alert in diag["alerts"]:
            lines.append(
                f"- **[{alert['severity'].upper()}] `{alert['code']}`** — "
                f"{alert['title']}: {alert['detail']}"
            )

    lines.extend(
        [
            "",
            "## Validator Telemetry",
            "",
            "| UID | Validator | Role | Stake | Dividend | Status |",
            "| --- | --- | --- | --- | --- | --- |",
        ]
    )
    for v in validators:
        status = "OFFLINE" if not v["active"] else ("CLONE_FLAG" if v["flaggedClone"] else "ACTIVE")
        lines.append(
            f"| {v['uid']} | {v['name']} | {v['role']} | {v['stake'] * 100:.2f}% | "
            f"{v['dividend'] * 100:.2f}% | {status} |"
        )

    lines.extend(
        [
            "",
            f"## Top Miner Emissions (Final Epoch {final_epoch['epoch']})",
            "",
            "| UID | Miner | Role | Clip C_j | Trust T_j | Incentive I_j |",
            "| --- | --- | --- | --- | --- | --- |",
        ]
    )
    for m in top_miners[:8]:
        lines.append(
            f"| {m['uid']} | {m['name']} | {m['role']} | {m['consensus']:.4f} | "
            f"{m['trust'] * 100:.1f}% | {m['incentive'] * 100:.2f}% |"
        )

    return "\n".join(lines)


def run_benchmark_suite(epochs: int = 12, seed: int = 2026) -> List[Dict[str, Any]]:
    rows = []
    for preset_name in PRESET_DEFINITIONS:
        t0 = time.perf_counter()
        res = simulate_scenario(preset=preset_name, epochs=epochs, seed=seed)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        rows.append(
            {
                "preset": preset_name,
                "label": res["presetMeta"]["label"],
                "healthIndex": res["summary"]["finalHealthIndex"],
                "healthBand": res["summary"]["healthBand"],
                "sybilResilience": res["summary"]["sybilResilience"],
                "gini": res["summary"]["gini"],
                "maxCosine": res["summary"]["maxCosineSimilarity"],
                "alerts": res["summary"]["alertCount"],
                "elapsedMs": round(elapsed_ms, 3),
            }
        )
    return rows


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="TaoForge Lab — Bittensor Yuma Consensus CLI & Stress-Test Harness"
    )
    parser.add_argument(
        "--preset",
        choices=list(PRESET_DEFINITIONS.keys()) + ["all"],
        default="healthy",
        help="Stress-test scenario preset (default: healthy)",
    )
    parser.add_argument("--epochs", type=int, default=None, help="Number of epochs to simulate")
    parser.add_argument("--kappa", type=float, default=None, help="Consensus clipping threshold kappa")
    parser.add_argument("--alpha", type=float, default=None, help="EMA bond decay factor alpha")
    parser.add_argument("--cabal-stake", type=float, default=None, help="Cabal/outlier stake fraction")
    parser.add_argument("--seed", type=int, default=2026, help="Deterministic PRNG seed")
    parser.add_argument(
        "--format",
        choices=["markdown", "json"],
        default="markdown",
        help="Output report format",
    )
    parser.add_argument(
        "--benchmark",
        action="store_true",
        help="Run full 5-preset stress-test benchmark suite",
    )

    args = parser.parse_args(argv)

    if args.benchmark or args.preset == "all":
        bench = run_benchmark_suite(epochs=args.epochs or 12, seed=args.seed)
        if args.format == "json":
            print(json.dumps({"benchmark": bench}, indent=2))
        else:
            print("# TaoForge Lab — Stress-Test Benchmark Suite\n")
            print("| Preset | Health | Band | Sybil Res | Gini | Max Cos | Alerts | Time (ms) |")
            print("| --- | --- | --- | --- | --- | --- | --- | --- |")
            for row in bench:
                print(
                    f"| `{row['preset']}` | {row['healthIndex']} | {row['healthBand']} | "
                    f"{row['sybilResilience']} | {row['gini']:.4f} | {row['maxCosine']:.4f} | "
                    f"{row['alerts']} | {row['elapsedMs']:.2f} |"
                )
        return 0

    result = simulate_scenario(
        preset=args.preset,
        epochs=args.epochs,
        kappa=args.kappa,
        alpha=args.alpha,
        cabal_stake=args.cabal_stake,
        seed=args.seed,
    )
    print(export_audit_report(result, fmt=args.format))
    return 0


if __name__ == "__main__":
    sys.exit(main())
