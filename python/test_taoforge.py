import json
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import taoforge_cli as tf


class TestTaoForgeYuma(unittest.TestCase):
    def test_stake_and_weight_normalization(self):
        res = tf.run_yuma_epoch(
            stakes=[2.0, 3.0, 5.0],
            weights=[
                [10.0, 10.0, 0.0],
                [1.0, 3.0, 0.0],
                [0.0, 0.0, 0.0],  # offline validator
            ],
            kappa=0.5,
            alpha=0.2,
        )
        self.assertAlmostEqual(sum(res["stakes"]), 1.0, places=9)
        self.assertAlmostEqual(sum(res["weights"][0]), 1.0, places=9)
        self.assertAlmostEqual(sum(res["weights"][1]), 1.0, places=9)
        self.assertEqual(res["weights"][2], [0.0, 0.0, 0.0])
        self.assertEqual(res["activeValidators"], [True, True, False])
        self.assertEqual(res["diagnostics"]["dropoutValidators"], [2])

    def test_weighted_median_clipping_bounds(self):
        # Stakes: [0.4, 0.4, 0.2], weights for miner 0: [0.8, 0.3, 0.5]
        # At kappa=0.5: sum(S where W>=0.8)=0.4 < 0.5; sum(S where W>=0.5)=0.6 >= 0.5 -> C_0 = 0.5
        c_val = tf.compute_weighted_median_clip([0.4, 0.4, 0.2], [0.8, 0.3, 0.5], kappa=0.5)
        self.assertAlmostEqual(c_val, 0.5, places=9)

        # At kappa=0.2: sum(S where W>=0.8)=0.4 >= 0.2 -> C_0 = 0.8
        c_low = tf.compute_weighted_median_clip([0.4, 0.4, 0.2], [0.8, 0.3, 0.5], kappa=0.2)
        self.assertAlmostEqual(c_low, 0.8, places=9)

    def test_ema_bond_update_and_dividends(self):
        stakes = [0.5, 0.5]
        weights = [[0.7, 0.3], [0.5, 0.5]]
        ep0 = tf.run_yuma_epoch(stakes=stakes, weights=weights, prev_bonds=None, kappa=0.5, alpha=0.25)
        for i in range(2):
            for j in range(2):
                self.assertAlmostEqual(
                    ep0["bonds"][i][j], 0.25 * ep0["clippedWeights"][i][j], places=9
                )

        ep1 = tf.run_yuma_epoch(
            stakes=stakes, weights=weights, prev_bonds=ep0["bonds"], kappa=0.5, alpha=0.25, epoch=1
        )
        for i in range(2):
            for j in range(2):
                expected = 0.25 * ep1["clippedWeights"][i][j] + 0.75 * ep0["bonds"][i][j]
                self.assertAlmostEqual(ep1["bonds"][i][j], expected, places=9)
        self.assertAlmostEqual(sum(ep1["dividends"]), 1.0, places=9)
        self.assertAlmostEqual(sum(ep1["incentives"]), 1.0, places=9)

    def test_weight_copying_detector_flags_cloned_validators(self):
        res = tf.simulate_scenario(preset="weight_copy", epochs=6, kappa=0.5, alpha=0.12)
        diag = res["finalEpoch"]["diagnostics"]
        self.assertGreaterEqual(diag["maxCosineSimilarity"], 0.995)
        self.assertGreater(len(diag["clonedPairs"]), 0)
        codes = {a["code"] for a in diag["alerts"]}
        self.assertIn("WEIGHT_COPY_DETECTED", codes)
        self.assertEqual(set(diag["suspectedCopiers"]), {5, 6, 7})

    def test_sybil_clipping_resilience_and_breach(self):
        # Minority Sybil cabal (0.35 < kappa=0.50) is suppressed by Yuma clipping
        res_defended = tf.simulate_scenario(
            preset="sybil_flood", epochs=8, kappa=0.5, alpha=0.12, cabal_stake=0.35
        )
        self.assertAlmostEqual(
            res_defended["finalEpoch"]["diagnostics"]["sybilEmissionShare"], 0.0, places=6
        )
        self.assertGreaterEqual(res_defended["summary"]["sybilResilience"], 80.0)

        # Majority Sybil cabal (0.58 >= kappa=0.50) breaches consensus clipping
        res_breached = tf.simulate_scenario(
            preset="sybil_flood", epochs=8, kappa=0.5, alpha=0.12, cabal_stake=0.58
        )
        self.assertGreater(
            res_breached["finalEpoch"]["diagnostics"]["sybilEmissionShare"], 0.5
        )
        self.assertEqual(res_breached["summary"]["healthBand"], "CRITICAL")

    def test_validator_dropout_and_low_kappa_presets(self):
        dropout = tf.simulate_scenario(preset="validator_dropout", epochs=6)
        self.assertEqual(dropout["finalEpoch"]["diagnostics"]["dropoutValidators"], [2, 4, 6])
        self.assertLess(dropout["finalEpoch"]["diagnostics"]["healthIndex"], dropout["trajectory"][0]["diagnostics"]["healthIndex"])

        low_k = tf.simulate_scenario(preset="low_kappa", epochs=6)
        codes = {a["code"] for a in low_k["finalEpoch"]["diagnostics"]["alerts"]}
        self.assertIn("LOW_KAPPA_RISK", codes)

    def test_cli_json_and_benchmark(self):
        cli_path = Path(__file__).resolve().parent / "taoforge_cli.py"
        proc = subprocess.run(
            [
                sys.executable,
                str(cli_path),
                "--preset",
                "weight_copy",
                "--epochs",
                "5",
                "--kappa",
                "0.5",
                "--alpha",
                "0.1",
                "--format",
                "json",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        parsed = json.loads(proc.stdout)
        self.assertEqual(parsed["preset"], "weight_copy")
        self.assertEqual(len(parsed["epochTrajectory"]), 5)
        self.assertGreater(len(parsed["alerts"]), 0)

        bench_proc = subprocess.run(
            [sys.executable, str(cli_path), "--benchmark", "--format", "json"],
            capture_output=True,
            text=True,
            check=True,
        )
        bench_data = json.loads(bench_proc.stdout)
        self.assertEqual(len(bench_data["benchmark"]), 5)


if __name__ == "__main__":
    unittest.main()
