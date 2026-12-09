/**
 * TaoForge Lab — Core Bittensor Yuma Consensus Engine
 * Zero external dependencies. Byte-identical between src/yuma-engine.mjs and docs/yuma-engine.mjs.
 */

export const ENGINE_VERSION = "1.0.0";

export const PRESET_DEFINITIONS = {
  healthy: {
    id: "healthy",
    label: "Healthy Subnet",
    description:
      "Independent validators with balanced stake distribution, organic miner quality tiers, and nominal kappa=0.50 clipping.",
    defaultKappa: 0.5,
    defaultAlpha: 0.12,
    defaultCabalStake: 0.0,
    defaultEpochs: 12,
  },
  weight_copy: {
    id: "weight_copy",
    label: "Weight-Copying Cabal",
    description:
      "Free-riding validators clone the top honest validator's weight vector to harvest dividends without independent inference.",
    defaultKappa: 0.5,
    defaultAlpha: 0.12,
    defaultCabalStake: 0.36,
    defaultEpochs: 12,
  },
  sybil_flood: {
    id: "sybil_flood",
    label: "Sybil Flood Attack",
    description:
      "Colluding stake targets low-utility Sybil miner UIDs. Yuma clipping suppresses Sybils when cabalStake < kappa.",
    defaultKappa: 0.5,
    defaultAlpha: 0.12,
    defaultCabalStake: 0.35,
    defaultEpochs: 12,
  },
  validator_dropout: {
    id: "validator_dropout",
    label: "Validator Dropout",
    description:
      "Three validators go offline at epoch 2, slashing active stake participation and eroding miner consensus trust.",
    defaultKappa: 0.5,
    defaultAlpha: 0.12,
    defaultCabalStake: 0.37,
    defaultEpochs: 12,
  },
  low_kappa: {
    id: "low_kappa",
    label: "Low-Kappa Vulnerability",
    description:
      "Dangerously low consensus threshold (kappa=0.18) lets a minority stake dictate clipping bounds for outlier miners.",
    defaultKappa: 0.18,
    defaultAlpha: 0.12,
    defaultCabalStake: 0.24,
    defaultEpochs: 12,
  },
};

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Deterministic 32-bit Mulberry32 PRNG matching the Python CLI implementation bit-for-bit.
 */
export function createRng(seed = 42) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeVector(vec) {
  const clean = vec.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = clean.reduce((acc, v) => acc + v, 0);
  if (total <= 0) {
    return clean.map(() => 0);
  }
  return clean.map((v) => v / total);
}

export function normalizeStakes(stakes) {
  const n = stakes.length;
  if (n === 0) return [];
  const norm = normalizeVector(stakes);
  const sum = norm.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) {
    return new Array(n).fill(1 / n);
  }
  return norm;
}

export function normalizeWeightMatrix(weights) {
  return weights.map((row) => {
    const clean = row.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    const sum = clean.reduce((acc, v) => acc + v, 0);
    if (sum <= 1e-15) {
      return { row: clean.map(() => 0), active: false };
    }
    return { row: clean.map((v) => v / sum), active: true };
  });
}

export function cosineSimilarity(vecA, vecB) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA <= 1e-18 || normB <= 1e-18) return 0;
  return clamp(dot / (Math.sqrt(normA) * Math.sqrt(normB)), 0, 1);
}

export function computeGini(values) {
  const n = values.length;
  if (n === 0) return 0;
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = clean.reduce((acc, v) => acc + v, 0);
  if (total <= 1e-15) return 0;
  const sorted = [...clean].sort((a, b) => a - b);
  let weightedSum = 0;
  for (let i = 0; i < n; i++) {
    weightedSum += (2 * (i + 1) - n - 1) * sorted[i];
  }
  return clamp(weightedSum / (n * total), 0, 1);
}

export function computeHHI(shares) {
  const n = shares.length;
  if (n === 0) return { hhi: 0, normalized: 0 };
  const norm = normalizeStakes(shares);
  const hhi = norm.reduce((acc, s) => acc + s * s, 0);
  if (n === 1) return { hhi: 1, normalized: 1 };
  const minHhi = 1 / n;
  const normalized = clamp((hhi - minHhi) / (1 - minHhi), 0, 1);
  return { hhi, normalized };
}

/**
 * Computes Bittensor weighted-median clipping threshold C_j for miner j:
 * Largest weight w such that sum_{i: W[i][j] >= w} S[i] >= kappa.
 */
export function computeWeightedMedianClip(stakes, columnWeights, kappa) {
  const pairs = stakes.map((s, idx) => ({
    s,
    w: columnWeights[idx] ?? 0,
  }));
  pairs.sort((a, b) => b.w - a.w);

  let cumStake = 0;
  let i = 0;
  while (i < pairs.length) {
    const w = pairs[i].w;
    while (i < pairs.length && pairs[i].w === w) {
      cumStake += pairs[i].s;
      i++;
    }
    if (cumStake + 1e-12 >= kappa) {
      return w;
    }
  }
  return pairs.length > 0 ? pairs[pairs.length - 1].w : 0;
}

/**
 * Executes a single epoch of Bittensor Yuma Consensus + diagnostics.
 */
export function runYumaEpoch({
  stakes,
  weights,
  prevBonds = null,
  kappa = 0.5,
  alpha = 0.1,
  copyThreshold = 0.985,
  validatorMeta = null,
  minerMeta = null,
  epoch = 0,
}) {
  const V = stakes.length;
  const M = weights[0]?.length ?? 0;
  const safeKappa = clamp(Number(kappa), 0.01, 1.0);
  const safeAlpha = clamp(Number(alpha), 0.01, 1.0);

  const S = normalizeStakes(stakes);
  const normalizedRows = normalizeWeightMatrix(weights);
  const W = normalizedRows.map((entry) => entry.row);
  const activeValidators = normalizedRows.map((entry) => entry.active);

  let activeStake = 0;
  const dropoutValidators = [];
  for (let i = 0; i < V; i++) {
    if (activeValidators[i]) {
      activeStake += S[i];
    } else {
      dropoutValidators.push(i);
    }
  }

  // Step 1: Weighted median clipping C_j
  const consensus = new Array(M).fill(0);
  for (let j = 0; j < M; j++) {
    const col = W.map((row) => row[j]);
    consensus[j] = computeWeightedMedianClip(S, col, safeKappa);
  }

  // Step 2: Clipped weights W_tilde[i][j] = min(W[i][j], C_j)
  const clippedWeights = Array.from({ length: V }, (_, i) =>
    Array.from({ length: M }, (_, j) => Math.min(W[i][j], consensus[j]))
  );

  // Step 3: Consensus ranks, miner trust T_j, and clipped vs raw totals
  const ranks = new Array(M).fill(0);
  const rawSupport = new Array(M).fill(0);
  const trust = new Array(M).fill(0);

  for (let j = 0; j < M; j++) {
    let r = 0;
    let raw = 0;
    let t = 0;
    for (let i = 0; i < V; i++) {
      r += S[i] * clippedWeights[i][j];
      raw += S[i] * W[i][j];
      if (W[i][j] > 1e-3) {
        t += S[i];
      }
    }
    ranks[j] = r;
    rawSupport[j] = raw;
    trust[j] = clamp(t, 0, 1);
  }

  // Step 4: Miner incentive I_j = ranks[j] / sum(ranks)
  const rankSum = ranks.reduce((acc, v) => acc + v, 0);
  const incentives =
    rankSum > 1e-15 ? ranks.map((r) => r / rankSum) : new Array(M).fill(0);

  // Step 5: EMA validator bonds B[i][j] = alpha * W_tilde[i][j] + (1 - alpha) * prevB[i][j]
  const bonds = Array.from({ length: V }, (_, i) =>
    Array.from({ length: M }, (_, j) => {
      const prev = prevBonds?.[i]?.[j] ?? 0;
      return safeAlpha * clippedWeights[i][j] + (1 - safeAlpha) * prev;
    })
  );

  // Step 6: Validator dividends D_i proportional to sum_j B[i][j] * I_j
  const rawDividends = new Array(V).fill(0);
  for (let i = 0; i < V; i++) {
    let acc = 0;
    for (let j = 0; j < M; j++) {
      acc += bonds[i][j] * incentives[j];
    }
    rawDividends[i] = acc;
  }
  const divSum = rawDividends.reduce((acc, v) => acc + v, 0);
  const dividends =
    divSum > 1e-15 ? rawDividends.map((d) => d / divSum) : new Array(V).fill(0);

  // Step 7: Diagnostics & Attack Detection
  const gini = computeGini(incentives);
  const stakeHhi = computeHHI(S);
  const dividendHhi = computeHHI(dividends);

  const clonedPairs = [];
  const flaggedValidatorSet = new Set();
  const suspectedCopierSet = new Set();
  let maxCosineSimilarity = 0;
  let pairCount = 0;
  let cosineSum = 0;

  for (let a = 0; a < V; a++) {
    if (!activeValidators[a]) continue;
    for (let b = a + 1; b < V; b++) {
      if (!activeValidators[b]) continue;
      const sim = cosineSimilarity(W[a], W[b]);
      cosineSum += sim;
      pairCount++;
      if (sim > maxCosineSimilarity) maxCosineSimilarity = sim;
      if (sim >= copyThreshold) {
        clonedPairs.push({
          v1: a,
          v2: b,
          similarity: Number(sim.toFixed(6)),
        });
        flaggedValidatorSet.add(a);
        flaggedValidatorSet.add(b);
        // Mark the lower-stake or higher-index validator as suspected copier
        const copier = S[b] <= S[a] ? b : a;
        suspectedCopierSet.add(copier);
      }
    }
  }
  const meanCosineSimilarity = pairCount > 0 ? cosineSum / pairCount : 0;

  let copyingStakeFraction = 0;
  for (const idx of suspectedCopierSet) {
    copyingStakeFraction += S[idx];
  }

  let totalRawStakeWeight = 0;
  let totalClippedDiff = 0;
  for (let i = 0; i < V; i++) {
    for (let j = 0; j < M; j++) {
      totalRawStakeWeight += S[i] * W[i][j];
      totalClippedDiff += S[i] * (W[i][j] - clippedWeights[i][j]);
    }
  }
  const clippedFraction =
    totalRawStakeWeight > 1e-15 ? totalClippedDiff / totalRawStakeWeight : 0;

  let sybilEmissionShare = 0;
  let lowTrustEmissionShare = 0;
  for (let j = 0; j < M; j++) {
    const isSybil = minerMeta?.[j]?.role === "sybil";
    if (isSybil) sybilEmissionShare += incentives[j];
    if (trust[j] + 1e-12 < Math.max(0.4, safeKappa)) {
      lowTrustEmissionShare += incentives[j];
    }
  }

  const dropoutStake = clamp(1 - activeStake, 0, 1);
  const kappaPenalty = safeKappa < 0.35 ? (0.35 - safeKappa) * 120 : 0;
  const sybilResilience = Number(
    clamp(
      100 -
        sybilEmissionShare * 110 -
        lowTrustEmissionShare * 55 -
        kappaPenalty -
        copyingStakeFraction * 45 -
        dropoutStake * 55 -
        clippedFraction * 18,
      0,
      100
    ).toFixed(1)
  );

  let healthScore = 0;
  if (activeStake > 1e-9) {
    const giniPenalty = Math.max(0, gini - 0.55) / 0.45;
    const rawHealth =
      activeStake * 25 +
      (1 - stakeHhi.normalized) * 20 +
      (1 - clamp(copyingStakeFraction * 2.0, 0, 1)) * 20 +
      (sybilResilience / 100) * 25 +
      (1 - clamp(giniPenalty, 0, 1)) * 10 -
      sybilEmissionShare * 45 -
      lowTrustEmissionShare * 25 -
      dropoutStake * 30 -
      (safeKappa < 0.35 ? (0.35 - safeKappa) * 90 : 0) -
      (clonedPairs.length > 0 ? 12 : 0);
    healthScore = Number(clamp(rawHealth, 0, 100).toFixed(1));
  }

  const healthBand =
    healthScore >= 75 ? "HEALTHY" : healthScore >= 50 ? "DEGRADED" : "CRITICAL";

  const alerts = [];
  if (clonedPairs.length > 0) {
    alerts.push({
      code: "WEIGHT_COPY_DETECTED",
      severity: copyingStakeFraction >= 0.2 ? "critical" : "warn",
      title: "Validator Weight-Copying Detected",
      detail: `${clonedPairs.length} validator pair(s) exhibit cosine similarity >= ${copyThreshold} (max ${maxCosineSimilarity.toFixed(4)}).`,
      metric: maxCosineSimilarity,
    });
  }
  if (dropoutValidators.length > 0) {
    alerts.push({
      code: "VALIDATOR_DROPOUT",
      severity: dropoutStake >= 0.25 ? "critical" : "warn",
      title: "Active Validator Dropout",
      detail: `${dropoutValidators.length} validator(s) offline (${(dropoutStake * 100).toFixed(1)}% stake inactive).`,
      metric: dropoutStake,
    });
  }
  if (safeKappa < 0.35) {
    alerts.push({
      code: "LOW_KAPPA_RISK",
      severity: safeKappa < 0.25 ? "critical" : "warn",
      title: "Low Consensus Clipping Threshold",
      detail: `kappa=${safeKappa.toFixed(2)} allows minority stake (<35%) to set upper clipping bounds C_j.`,
      metric: safeKappa,
    });
  }
  if (sybilEmissionShare > 0.05 || lowTrustEmissionShare > 0.12) {
    alerts.push({
      code: "SYBIL_LEAKAGE",
      severity: sybilEmissionShare > 0.15 || lowTrustEmissionShare > 0.25 ? "critical" : "warn",
      title: "Emission Leakage to Low-Consensus / Sybil Miners",
      detail: `Sybil share ${(sybilEmissionShare * 100).toFixed(1)}%, low-trust share ${(lowTrustEmissionShare * 100).toFixed(1)}%.`,
      metric: Math.max(sybilEmissionShare, lowTrustEmissionShare),
    });
  }
  if (clippedFraction > 0.25) {
    alerts.push({
      code: "HIGH_CLIPPING_PRESSURE",
      severity: clippedFraction > 0.45 ? "warn" : "info",
      title: "Elevated Yuma Clipping Pressure",
      detail: `${(clippedFraction * 100).toFixed(1)}% of stake-weighted submissions were clipped by consensus bounds C_j.`,
      metric: clippedFraction,
    });
  }
  if (stakeHhi.normalized > 0.25) {
    alerts.push({
      code: "HIGH_CONCENTRATION",
      severity: stakeHhi.normalized > 0.45 ? "critical" : "warn",
      title: "High Validator Stake Concentration",
      detail: `Normalized HHI is ${stakeHhi.normalized.toFixed(3)} (raw HHI ${stakeHhi.hhi.toFixed(3)}).`,
      metric: stakeHhi.normalized,
    });
  }
  if (gini > 0.65) {
    alerts.push({
      code: "EMISSION_SKEW",
      severity: gini > 0.78 ? "critical" : "warn",
      title: "High Miner Emission Inequality",
      detail: `Miner emission Gini coefficient reached ${gini.toFixed(3)}.`,
      metric: gini,
    });
  }

  return {
    epoch,
    params: { kappa: safeKappa, alpha: safeAlpha },
    stakes: S,
    weights: W,
    activeValidators,
    consensus,
    clippedWeights,
    ranks,
    trust,
    incentives,
    bonds,
    dividends,
    validatorMeta:
      validatorMeta ??
      Array.from({ length: V }, (_, i) => ({
        uid: i,
        name: `V${i}`,
        role: "honest",
      })),
    minerMeta:
      minerMeta ??
      Array.from({ length: M }, (_, j) => ({
        uid: j,
        name: `M${j}`,
        role: "honest",
      })),
    diagnostics: {
      gini: Number(gini.toFixed(6)),
      hhi: Number(stakeHhi.hhi.toFixed(6)),
      hhiNormalized: Number(stakeHhi.normalized.toFixed(6)),
      dividendHhi: Number(dividendHhi.hhi.toFixed(6)),
      activeStake: Number(activeStake.toFixed(6)),
      dropoutStake: Number(dropoutStake.toFixed(6)),
      dropoutValidators,
      clonedPairs,
      flaggedValidators: Array.from(flaggedValidatorSet).sort((a, b) => a - b),
      suspectedCopiers: Array.from(suspectedCopierSet).sort((a, b) => a - b),
      copyingStakeFraction: Number(copyingStakeFraction.toFixed(6)),
      maxCosineSimilarity: Number(maxCosineSimilarity.toFixed(6)),
      meanCosineSimilarity: Number(meanCosineSimilarity.toFixed(6)),
      clippedFraction: Number(clippedFraction.toFixed(6)),
      sybilEmissionShare: Number(sybilEmissionShare.toFixed(6)),
      lowTrustEmissionShare: Number(lowTrustEmissionShare.toFixed(6)),
      sybilResilience,
      healthIndex: healthScore,
      healthBand,
      alerts,
    },
  };
}

const VALIDATOR_NAMES = [
  "V0 AlphaVal",
  "V1 TaoCore",
  "V2 Foundry",
  "V3 Nexus",
  "V4 Sentinel",
  "V5 Vertex",
  "V6 Drift",
  "V7 Pulse",
];

function buildBaseQualities(minerCount, epoch, rng) {
  const base = [];
  for (let j = 0; j < minerCount; j++) {
    const tier = Math.max(0.18, 1.0 - 0.07 * j);
    const wave = 1 + 0.08 * Math.sin(epoch * 0.45 + j * 0.7);
    const jitter = 0.96 + 0.08 * rng();
    base.push(tier * wave * jitter);
  }
  return base;
}

function buildScenarioEpochData(preset, epoch, cabalStake, rng) {
  const V = 8;
  const M = preset === "sybil_flood" ? 14 : 12;

  const validatorMeta = Array.from({ length: V }, (_, i) => ({
    uid: i,
    name: VALIDATOR_NAMES[i],
    role: "honest",
  }));
  const minerMeta = Array.from({ length: M }, (_, j) => ({
    uid: j,
    name: preset === "sybil_flood" && j >= 10 ? `M${j} Sybil` : `M${j}`,
    role: preset === "sybil_flood" && j >= 10 ? "sybil" : "honest",
  }));

  let stakes;
  const safeCabal = clamp(cabalStake, 0.05, 0.85);

  if (preset === "healthy") {
    stakes = [0.18, 0.16, 0.15, 0.14, 0.12, 0.1, 0.09, 0.06];
  } else if (preset === "weight_copy") {
    const honestShares = [0.28, 0.24, 0.2, 0.16, 0.12];
    const cabalShares = [0.38, 0.34, 0.28];
    stakes = [
      ...honestShares.map((x) => x * (1 - safeCabal)),
      ...cabalShares.map((x) => x * safeCabal),
    ];
    for (const idx of [5, 6, 7]) validatorMeta[idx].role = "copier";
  } else if (preset === "sybil_flood") {
    const honestShares = [0.26, 0.23, 0.2, 0.17, 0.14];
    const cabalShares = [0.38, 0.34, 0.28];
    stakes = [
      ...honestShares.map((x) => x * (1 - safeCabal)),
      ...cabalShares.map((x) => x * safeCabal),
    ];
    for (const idx of [5, 6, 7]) validatorMeta[idx].role = "sybil_ally";
  } else if (preset === "validator_dropout") {
    const dropoutShares = [0.4, 0.34, 0.26];
    const onlineShares = [0.27, 0.24, 0.2, 0.16, 0.13];
    // Validators 2, 4, 6 represent the dropout cohort
    stakes = [
      onlineShares[0] * (1 - safeCabal),
      onlineShares[1] * (1 - safeCabal),
      dropoutShares[0] * safeCabal,
      onlineShares[2] * (1 - safeCabal),
      dropoutShares[1] * safeCabal,
      onlineShares[3] * (1 - safeCabal),
      dropoutShares[2] * safeCabal,
      onlineShares[4] * (1 - safeCabal),
    ];
  } else if (preset === "low_kappa") {
    const cabalShares = [0.55, 0.45];
    const honestShares = [0.22, 0.2, 0.18, 0.16, 0.13, 0.11];
    stakes = [
      ...honestShares.map((x) => x * (1 - safeCabal)),
      ...cabalShares.map((x) => x * safeCabal),
    ];
    for (const idx of [6, 7]) validatorMeta[idx].role = "outlier";
  } else {
    throw new Error(`Unknown preset: ${preset}`);
  }

  const qualities = buildBaseQualities(M, epoch, rng);
  const weights = [];

  for (let i = 0; i < V; i++) {
    const row = new Array(M).fill(0);
    for (let j = 0; j < M; j++) {
      // Independent validator evaluation noise + mild specialty affinity
      const specialty = 0.52 + 0.76 * (0.5 + 0.5 * Math.sin((i + 1) * 1.9 + j * 1.3));
      const noise = 0.45 + 1.1 * rng();
      row[j] = qualities[j] * specialty * noise;
    }

    if (preset === "sybil_flood") {
      if (i < 5) {
        for (let j = 10; j < M; j++) row[j] = 0;
      } else {
        for (let j = 0; j < 10; j++) row[j] *= 0.03;
        for (let j = 10; j < M; j++) {
          const sybilBias = 0.4 + 1.2 * ((j - 10 === (i - 5) % 4) ? 1.5 : rng());
          row[j] = sybilBias;
        }
      }
    } else if (preset === "validator_dropout") {
      if (epoch >= 2 && (i === 2 || i === 4 || i === 6)) {
        validatorMeta[i].role = "offline";
        for (let j = 0; j < M; j++) row[j] = 0;
      }
    } else if (preset === "low_kappa") {
      if (i < 6) {
        row[10] = 0;
        row[11] = 0;
      } else {
        for (let j = 0; j < 10; j++) row[j] *= 0.04;
        row[10] = i === 6 ? 2.8 : 1.4;
        row[11] = i === 6 ? 1.3 : 2.9;
      }
    }
    weights.push(row);
  }

  if (preset === "weight_copy") {
    // V5, V6, V7 copy V0's weight vector with imperceptible noise
    for (const copier of [5, 6, 7]) {
      for (let j = 0; j < M; j++) {
        weights[copier][j] = weights[0][j] * (1 + (rng() - 0.5) * 0.004);
      }
    }
  }

  return { stakes, weights, validatorMeta, minerMeta };
}

/**
 * Runs a full multi-epoch scenario simulation returning trajectory & final state.
 */
export function simulateScenario(options = {}) {
  const preset = options.preset ?? "healthy";
  const def = PRESET_DEFINITIONS[preset];
  if (!def) {
    throw new Error(
      `Unsupported preset "${preset}". Valid presets: ${Object.keys(PRESET_DEFINITIONS).join(", ")}`
    );
  }

  const epochs = clamp(Math.round(Number(options.epochs ?? def.defaultEpochs)), 1, 60);
  const kappa = clamp(Number(options.kappa ?? def.defaultKappa), 0.05, 0.95);
  const alpha = clamp(Number(options.alpha ?? def.defaultAlpha), 0.01, 0.9);
  const cabalStake = clamp(
    Number(options.cabalStake ?? def.defaultCabalStake),
    0.0,
    0.85
  );
  const seed = Number(options.seed ?? 2026);
  const rng = createRng(seed);

  let prevBonds = null;
  const trajectory = [];

  for (let epoch = 0; epoch < epochs; epoch++) {
    const { stakes, weights, validatorMeta, minerMeta } = buildScenarioEpochData(
      preset,
      epoch,
      cabalStake,
      rng
    );

    const epochResult = runYumaEpoch({
      stakes,
      weights,
      prevBonds,
      kappa,
      alpha,
      validatorMeta,
      minerMeta,
      epoch,
    });
    prevBonds = epochResult.bonds;
    trajectory.push(epochResult);
  }

  const finalEpoch = trajectory[trajectory.length - 1];
  const avgHealth = Number(
    (
      trajectory.reduce((acc, e) => acc + e.diagnostics.healthIndex, 0) /
      trajectory.length
    ).toFixed(1)
  );

  return {
    engineVersion: ENGINE_VERSION,
    preset,
    presetMeta: def,
    config: { epochs, kappa, alpha, cabalStake, seed },
    trajectory,
    finalEpoch,
    summary: {
      finalHealthIndex: finalEpoch.diagnostics.healthIndex,
      averageHealthIndex: avgHealth,
      healthBand: finalEpoch.diagnostics.healthBand,
      gini: finalEpoch.diagnostics.gini,
      hhi: finalEpoch.diagnostics.hhi,
      hhiNormalized: finalEpoch.diagnostics.hhiNormalized,
      sybilResilience: finalEpoch.diagnostics.sybilResilience,
      maxCosineSimilarity: finalEpoch.diagnostics.maxCosineSimilarity,
      clonedPairCount: finalEpoch.diagnostics.clonedPairs.length,
      dropoutCount: finalEpoch.diagnostics.dropoutValidators.length,
      alertCount: finalEpoch.diagnostics.alerts.length,
    },
  };
}

/**
 * Produces a deterministic Markdown or JSON Subnet Health Audit Report.
 */
export function exportAuditReport(simResult, options = {}) {
  const format = (options.format ?? "markdown").toLowerCase();
  const { preset, presetMeta, config, finalEpoch, summary, trajectory } = simResult;
  const diag = finalEpoch.diagnostics;

  const topMiners = finalEpoch.minerMeta
    .map((m, j) => ({
      uid: m.uid,
      name: m.name,
      role: m.role,
      incentive: finalEpoch.incentives[j],
      consensus: finalEpoch.consensus[j],
      trust: finalEpoch.trust[j],
    }))
    .sort((a, b) => b.incentive - a.incentive);

  const validators = finalEpoch.validatorMeta.map((v, i) => ({
    uid: v.uid,
    name: v.name,
    role: v.role,
    stake: finalEpoch.stakes[i],
    dividend: finalEpoch.dividends[i],
    active: finalEpoch.activeValidators[i],
    flaggedClone: diag.flaggedValidators.includes(i),
  }));

  if (format === "json") {
    return JSON.stringify(
      {
        reportType: "TaoForge Subnet Yuma Audit",
        engineVersion: simResult.engineVersion,
        preset,
        label: presetMeta.label,
        config,
        summary,
        alerts: diag.alerts,
        clonedPairs: diag.clonedPairs,
        validators,
        topMiners,
        epochTrajectory: trajectory.map((e) => ({
          epoch: e.epoch,
          healthIndex: e.diagnostics.healthIndex,
          gini: e.diagnostics.gini,
          sybilResilience: e.diagnostics.sybilResilience,
          activeStake: e.diagnostics.activeStake,
          maxCosineSimilarity: e.diagnostics.maxCosineSimilarity,
        })),
      },
      null,
      2
    );
  }

  const lines = [
    `# TaoForge Lab — Yuma Consensus Audit Report`,
    ``,
    `- **Scenario**: ${presetMeta.label} (\`${preset}\`)`,
    `- **Parameters**: \`epochs=${config.epochs}\`, \`kappa=${config.kappa.toFixed(2)}\`, \`alpha=${config.alpha.toFixed(2)}\`, \`cabalStake=${config.cabalStake.toFixed(2)}\`, \`seed=${config.seed}\``,
    `- **Final Subnet Health Index**: **${summary.finalHealthIndex} / 100** (${summary.healthBand})`,
    `- **Average Trajectory Health**: ${summary.averageHealthIndex} / 100`,
    `- **Sybil Resilience Score**: ${summary.sybilResilience} / 100`,
    `- **Miner Emission Gini**: ${summary.gini.toFixed(4)}`,
    `- **Validator Stake HHI**: ${summary.hhi.toFixed(4)} (normalized: ${summary.hhiNormalized.toFixed(4)})`,
    `- **Max Validator Cosine Similarity**: ${summary.maxCosineSimilarity.toFixed(4)}`,
    ``,
    `## Anomaly Alerts (${diag.alerts.length})`,
    ``,
  ];

  if (diag.alerts.length === 0) {
    lines.push(`- None. Subnet consensus parameters and validator signals are nominal.`);
  } else {
    for (const a of diag.alerts) {
      lines.push(`- **[${a.severity.toUpperCase()}] \`${a.code}\`** — ${a.title}: ${a.detail}`);
    }
  }

  lines.push(
    ``,
    `## Validator Telemetry`,
    ``,
    `| UID | Validator | Role | Stake | Dividend | Status |`,
    `| --- | --- | --- | --- | --- | --- |`
  );
  for (const v of validators) {
    const status = !v.active
      ? "OFFLINE"
      : v.flaggedClone
      ? "CLONE_FLAG"
      : "ACTIVE";
    lines.push(
      `| ${v.uid} | ${v.name} | ${v.role} | ${(v.stake * 100).toFixed(2)}% | ${(v.dividend * 100).toFixed(2)}% | ${status} |`
    );
  }

  lines.push(
    ``,
    `## Top Miner Emissions (Final Epoch ${finalEpoch.epoch})`,
    ``,
    `| UID | Miner | Role | Clip C_j | Trust T_j | Incentive I_j |`,
    `| --- | --- | --- | --- | --- | --- |`
  );
  for (const m of topMiners.slice(0, 8)) {
    lines.push(
      `| ${m.uid} | ${m.name} | ${m.role} | ${m.consensus.toFixed(4)} | ${(m.trust * 100).toFixed(1)}% | ${(m.incentive * 100).toFixed(2)}% |`
    );
  }

  return lines.join("\n");
}
