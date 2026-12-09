"""Fast SQL contract tests without running the simulation."""
import unittest
from pathlib import Path

import duckdb


class GarageAnalysisTest(unittest.TestCase):
    def test_curves_preserve_unreached_values_and_direction(self):
        with duckdb.connect() as db:
            db.execute("""
                CREATE TABLE garage_raw AS
                SELECT 'blue' AS car, 'street' AS surface, 'speed' AS attribute,
                       p AS points, {'speed': p} AS allocation,
                       {
                         'straight': {'maxSpeed': 100.0 + p, 'secondsToSpeed': [1.0, 2.0, CASE WHEN p >= 5 THEN 3.0 END]},
                         'braking': {'low': {'stopped': true, 'distance': 25.0}, 'high': {'stopped': p >= 5, 'distance': 50.0, 'seconds': 2.0}},
                         'brakeTurn': {'high': {'finalRotationDegrees': -20.0, 'peakSlipDegrees': 30.0, 'meanSlipDegrees': 10.0}},
                         'handling': {'low': {'effectiveTurnRadius': 30.0, 'totalRotationDegrees': 100.0},
                                      'high': {'effectiveTurnRadius': 40.0, 'totalRotationDegrees': 100.0, 'meanSlipDegrees': 12.0, 'finalSpeed': 80.0}},
                         'transition': {'speeds': [100.0, 110.0, 120.0]}
                       } AS probe
                FROM range(1, 11) AS t(p)
            """)
            db.execute(Path(__file__).with_name("garage-analysis.sql").read_text())
            self.assertEqual(db.execute("""
                SELECT count(*), count(raw_delta), max(raw_delta)
                FROM curves WHERE metric = 'max_speed'
            """).fetchone(), (10, 9, 1.0))
            self.assertEqual(db.execute("""
                SELECT comparisons, measured, newly_reached
                FROM marginal_effects WHERE metric = 'time_to_150'
            """).fetchone(), (9, 5, 1))
            self.assertEqual(db.execute("""
                SELECT value, control_value, raw_delta, benefit
                FROM curves WHERE metric = 'high_turn_radius' AND points = 10
            """).fetchone(), (40.0, 40.0, 0.0, None))
            self.assertEqual(db.execute("""
                SELECT value FROM curves
                WHERE metric = 'high_stop_distance' AND points = 1
            """).fetchone(), (None,))


if __name__ == "__main__":
    unittest.main()
