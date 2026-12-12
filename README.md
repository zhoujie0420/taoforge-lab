# TaoForge Lab

**Bittensor Subnet Yuma Consensus Simulator, Stress-Test Harness & Emission Forecaster**

Built for the **2026 Bittensor Global Hackathon (Track 2: Developer Tools & Infrastructure)** with **zero external dependencies** (pure Node.js 22 ESM, Python 3 stdlib, and self-contained HTML5/Canvas/CSS/JS for GitHub Pages).

## Prototype & Pitch

- **Live prototype:** [TaoForge Lab](https://zhoujie0420.github.io/taoforge-lab/)
- **Demo video:** [Watch the walkthrough](https://youtu.be/29GMKqAB1nQ)
- **Track:** Developer Tools & Infrastructure — a local-first test bench for subnet teams to inspect Yuma-style emissions and probe consensus behavior under weight copying, Sybil pressure, validator outages, and weak `kappa` settings.
- **Short pitch:** Subnet builders need a fast way to see how validator weights and adversarial behavior change miner emissions before they deploy incentive changes. TaoForge Lab gives them a deterministic, browser-based simulator plus a CLI they can run in CI. The first users are subnet developers, validators, and researchers; they can use it free to validate scenarios and export audit reports. Adoption starts with open-source examples and Bittensor developer communities, followed by integrations that import real metagraph snapshots and run repeatable checks in deployment pipelines.
- **Build disclosure:** This repository was created during the hackathon build period, beginning 9 December 2026. Development is disclosed in the repository commit history.
- **Scope:** The current prototype is a deterministic simulator. It does not connect to a live Bittensor chain or submit on-chain weight updates.

---

## Key Capabilities

- **Exact Bittensor Yuma Consensus Engine** (`src/yuma-engine.mjs`, byte-identical to `docs/yuma-engine.mjs`, and bit-for-bit matched in `python/taoforge_cli.py`):
  - Stake normalization ($\sum S_i = 1$) and row-wise validator weight normalization ($W_{ij}$).
  - Weighted median consensus clipping $C_j = \max \{ w : \sum_{i: W_{ij} \ge w} S_i \ge \kappa \}$.
  - Clipped weights $\tilde{W}_{ij} = \min(W_{ij}, C_j)$, consensus ranks $R_j = \sum_i S_i \tilde{W}_{ij}$, and miner trust $T_j$.
  - EMA validator bonds $B_{ij}^{(t)} = \alpha \tilde{W}_{ij} + (1 - \alpha) B_{ij}^{(t-1)}$, miner incentives $I_j$, and validator dividends $D_i \propto \sum_j B_{ij} I_j$.
- **Attack & Telemetry Diagnostics**:
  - Miner emission **Gini coefficient**, validator stake **HHI** (raw & normalized), **Cosine Similarity / Weight-Copying Detector** ($\cos \ge 0.985$), **Sybil Noise Resilience Score (0–100)**, and composite **Subnet Health Index (0–100)**.
- **5 Deterministic Stress-Test Presets**:
  1. `healthy` — Organic miner tiers, independent validator probes, nominal $\kappa = 0.50$.
  2. `weight_copy` — Free-riding cabal (`V5..V7`) cloning `V0`'s weight vector ($\cos > 0.999$).
  3. `sybil_flood` — Colluding stake targeting Sybil miners (`M10..M13`); clipped when `cabalStake < kappa`, breached when `cabalStake >= kappa`.
  4. `validator_dropout` — Cohort (`V2, V4, V6`) goes offline at epoch `t = 2`, slashing active stake and trust.
  5. `low_kappa` — Weak $\kappa = 0.18$ threshold letting minority stake dictate upper clipping bounds $C_j$.
- **Interactive Telemetry Terminal (`docs/`)**:
  - Dark Bittensor telemetry aesthetic (`#070b12` void, `#14b8a6` teal, `#f59e0b` amber, `#f43f5e` crimson).
  - Animated `<canvas>` Metagraph Weight & EMA Bond Flow graph with live emission particles and node hover inspection.
  - Real-time grouped `<canvas>` bar charts (`I_j & C_j`, `D_i vs S_i`) and multi-epoch telemetry trajectory curves.
  - Live `kappa`, `alpha`, `cabalStake`, `epochs`, and epoch-scrubber controls + one-click Markdown & JSON audit report export.
  - Scripted walkthrough hook: `window.__taoforgeDemo(presetName)`.

---

## Project Structure

```text
taoforge-lab/
├── docs/                   # GitHub Pages static web app (no CDN)
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── yuma-engine.mjs     # Byte-identical to src/yuma-engine.mjs
├── src/
│   └── yuma-engine.mjs     # Core Node.js ESM Yuma Consensus simulator
├── python/
│   ├── taoforge_cli.py     # Pure Python 3 stdlib CLI & benchmark suite
│   └── test_taoforge.py    # Python unittest suite
├── tests/
│   └── yuma.test.mjs       # Node.js built-in test runner suite
├── package.json
└── README.md
```

---

## Quick Start

### 1. Run Node.js Syntax Checks & Tests

```bash
npm run check
npm test
```

Verify byte-identity between `src/yuma-engine.mjs` and `docs/yuma-engine.mjs`:

```bash
diff -u src/yuma-engine.mjs docs/yuma-engine.mjs
```

### 2. Run Python CLI, Benchmarks & Tests

```bash
# Run Python unittest suite
python3 -m unittest discover -s python -v

# Run 5-preset stress-test benchmark table
python3 python/taoforge_cli.py --benchmark

# Run a custom scenario and export Markdown or JSON audit report
python3 python/taoforge_cli.py --preset weight_copy --epochs 12 --kappa 0.5 --alpha 0.1 --format markdown
python3 python/taoforge_cli.py --preset sybil_flood --epochs 12 --kappa 0.5 --cabal-stake 0.58 --format json
```

### 3. Launch Interactive Web UI Locally

Serve `docs/` with any static file server (e.g. Python stdlib):

```bash
python3 -m http.server 8080 --directory docs
```

Then open `http://localhost:8080` in your browser (or deploy `docs/` directly to GitHub Pages).
