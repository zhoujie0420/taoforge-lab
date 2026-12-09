import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PRESET_DEFINITIONS,
  computeWeightedMedianClip,
  exportAuditReport,
  runYumaEpoch,
  simulateScenario,
} from "../src/yuma-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("src/yuma-engine.mjs and docs/yuma-engine.mjs are byte-identical", () => {
  const srcBytes = fs.readFileSync(path.join(rootDir, "src/yuma-engine.mjs"));
  const docsBytes = fs.readFileSync(path.join(rootDir, "docs/yuma-engine.mjs"));
  assert.equal(Buffer.compare(srcBytes, docsBytes), 0);
});

test("normalizes stakes and validator weight rows while marking zero-row dropouts", () => {
  const res = runYumaEpoch({
    stakes: [2, 3, 5],
    weights: [
      [10, 10, 0],
      [1, 3, 0],
      [0, 0, 0],
    ],
    kappa: 0.5,
    alpha: 0.2,
  });

  const stakeSum = res.stakes.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(stakeSum - 1) < 1e-9);
  assert.ok(Math.abs(res.weights[0].reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.abs(res.weights[1].reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.deepEqual(res.weights[2], [0, 0, 0]);
  assert.deepEqual(res.activeValidators, [true, true, false]);
  assert.deepEqual(res.diagnostics.dropoutValidators, [2]);
});

test("computes weighted median clipping threshold C_j accurately", () => {
  const clipHalf = computeWeightedMedianClip([0.4, 0.4, 0.2], [0.8, 0.3, 0.5], 0.5);
  assert.ok(Math.abs(clipHalf - 0.5) < 1e-9);

  const clipLow = computeWeightedMedianClip([0.4, 0.4, 0.2], [0.8, 0.3, 0.5], 0.2);
  assert.ok(Math.abs(clipLow - 0.8) < 1e-9);
});

test("updates EMA validator bonds and normalizes incentives and dividends", () => {
  const stakes = [0.5, 0.5];
  const weights = [
    [0.7, 0.3],
    [0.5, 0.5],
  ];
  const ep0 = runYumaEpoch({ stakes, weights, prevBonds: null, kappa: 0.5, alpha: 0.25 });
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      assert.ok(Math.abs(ep0.bonds[i][j] - 0.25 * ep0.clippedWeights[i][j]) < 1e-9);
    }
  }

  const ep1 = runYumaEpoch({
    stakes,
    weights,
    prevBonds: ep0.bonds,
    kappa: 0.5,
    alpha: 0.25,
    epoch: 1,
  });
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      const expected = 0.25 * ep1.clippedWeights[i][j] + 0.75 * ep0.bonds[i][j];
      assert.ok(Math.abs(ep1.bonds[i][j] - expected) < 1e-9);
    }
  }
  assert.ok(Math.abs(ep1.incentives.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.abs(ep1.dividends.reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test("weight-copying detector flags cloned validators while healthy subnet stays clean", () => {
  const healthy = simulateScenario({ preset: "healthy", epochs: 8 });
  assert.equal(healthy.finalEpoch.diagnostics.clonedPairs.length, 0);
  assert.equal(healthy.finalEpoch.diagnostics.healthBand, "HEALTHY");

  const copy = simulateScenario({ preset: "weight_copy", epochs: 8 });
  const diag = copy.finalEpoch.diagnostics;
  assert.ok(diag.maxCosineSimilarity >= 0.995);
  assert.ok(diag.clonedPairs.length > 0);
  assert.deepEqual(diag.suspectedCopiers, [5, 6, 7]);
  assert.ok(diag.alerts.some((a) => a.code === "WEIGHT_COPY_DETECTED"));
});

test("Sybil stress check suppresses minority Sybils and detects majority breach", () => {
  const defended = simulateScenario({
    preset: "sybil_flood",
    epochs: 8,
    kappa: 0.5,
    cabalStake: 0.35,
  });
  assert.equal(defended.finalEpoch.diagnostics.sybilEmissionShare, 0);
  assert.ok(defended.summary.sybilResilience >= 80);

  const breached = simulateScenario({
    preset: "sybil_flood",
    epochs: 8,
    kappa: 0.5,
    cabalStake: 0.58,
  });
  assert.ok(breached.finalEpoch.diagnostics.sybilEmissionShare > 0.5);
  assert.equal(breached.summary.healthBand, "CRITICAL");
});

test("exports deterministic Markdown and JSON audit reports for all presets", () => {
  for (const preset of Object.keys(PRESET_DEFINITIONS)) {
    const sim = simulateScenario({ preset, epochs: 6 });
    const md = exportAuditReport(sim, { format: "markdown" });
    assert.match(md, /TaoForge Lab — Yuma Consensus Audit Report/);
    assert.match(md, new RegExp(preset));

    const jsonStr = exportAuditReport(sim, { format: "json" });
    const parsed = JSON.parse(jsonStr);
    assert.equal(parsed.preset, preset);
    assert.equal(parsed.epochTrajectory.length, 6);
    assert.ok(Array.isArray(parsed.topMiners));
    assert.ok(Array.isArray(parsed.validators));
  }
});
