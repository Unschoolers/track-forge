#!/usr/bin/env python3
"""Analyze controlled garage measurements offline with DuckDB; no game dependency."""
import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

SQL = Path(__file__).with_name("garage-analysis.sql")
EXPORTS = (
    "factory", "factory_comparison", "curves", "marginal_effects",
    "marginal_by_point", "car_point_effects", "fleet_point_spread",
    "scope_findings", "brake_overlap",
)
PRIMARY = """(
    (attribute = 'speed' AND metric = 'max_speed')
 OR (attribute = 'acceleration' AND metric IN ('time_to_50', 'time_to_100', 'time_to_150'))
 OR (attribute = 'braking' AND metric IN ('high_stop_distance', 'brake_turn_mean_slip'))
 OR (attribute = 'handling' AND metric IN ('high_turn_radius', 'high_turn_slip', 'high_turn_speed'))
 OR (attribute = 'offroad' AND metric IN ('max_speed', 'entry_speed_5s'))
)"""


def display(value):
    if value is None:
        return "—"
    if isinstance(value, float):
        return f"{value:.3f}"
    return str(value)


def table(db, query):
    result = db.execute(query)
    names = [column[0] for column in result.description]
    lines = ["| " + " | ".join(names) + " |",
             "| " + " | ".join("---" for _ in names) + " |"]
    lines.extend("| " + " | ".join(map(display, row)) + " |"
                 for row in result.fetchall())
    return "\n".join(lines)


def validate(db):
    counts = db.execute("""
        SELECT count(*), count(DISTINCT (car, surface, attribute, points)),
               count(DISTINCT car), count(DISTINCT surface)
        FROM garage_raw
    """).fetchone()
    if counts != (816, 816, 4, 4):
        raise ValueError(f"Incomplete or duplicated garage matrix: {counts}")
    incomplete = db.execute("""
        SELECT car, surface, attribute, count(*) FROM garage_raw
        GROUP BY ALL HAVING count(*) <> CASE WHEN attribute = 'factory' THEN 1 ELSE 10 END
            OR min(points) <> CASE WHEN attribute = 'factory' THEN 5 ELSE 1 END
            OR max(points) <> CASE WHEN attribute = 'factory' THEN 5 ELSE 10 END
    """).fetchall()
    if incomplete:
        raise ValueError(f"Invalid point sweeps: {incomplete}")


def report(db):
    meta = db.execute("""
        SELECT revision, tuningRevision, schemaVersion, runtime.totalMs,
               minSlipSampleSpeed FROM garage_input
    """).fetchone()
    if meta is None:
        raise ValueError("Missing report metadata")
    revision, tuning, schema, runtime, slip_min = meta
    lines = [
        "# Garage balance analysis",
        f"Revision: {revision} · {tuning} · schema {schema} · simulation {runtime / 1000:.2f}s.",
        f"Slip samples require speed ≥ {slip_min} units/s.",
        "Goal: compare cars and tune point effectiveness while preserving surface specialties. "
        "No single overall score or automatic tuning recommendation.",
        "## Factory performance",
        "All figures are measured in game units, seconds or degrees. A missing target is not zero.",
        table(db, """SELECT car, surface, max_speed, time_to_100, high_stop_distance,
                     high_turn_radius, high_turn_slip, high_turn_speed
                     FROM factory ORDER BY surface, car"""),
        "## Mean marginal effects by surface",
        "Raw delta is next point minus previous point; benefit is direction-adjusted only "
        "where a direction is meaningful. A smaller radius alone does not prove better handling.",
        table(db, f"""SELECT attribute, surface, metric, measured, comparisons,
                     mean_delta, mean_benefit, adverse, newly_reached, newly_unreached
                     FROM marginal_effects WHERE {PRIMARY}
                     ORDER BY attribute, surface, metric"""),
        "## Fleet point effectiveness",
        "Compare the same metric and surface across cars. Relative values use each car's "
        "point-five sweep control, not its factory build. The full per-car curves are in Parquet.",
        table(db, f"""SELECT attribute, surface, metric, cars_measured,
                     weakest_mean_benefit, strongest_mean_benefit, absolute_spread,
                     weakest_relative_benefit, strongest_relative_benefit
                     FROM fleet_point_spread WHERE {PRIMARY} AND cars_measured > 0
                     ORDER BY attribute, surface, metric"""),
        "## Scope checks",
        "Non-zero observed changes warrant review, not automatic failure. Missing comparisons "
        "cannot establish invariance.",
        table(db, """SELECT attribute, surface, metric, measured, comparisons,
                     largest_absolute_delta FROM scope_findings
                     WHERE measured <> comparisons OR largest_absolute_delta > 1e-6
                     ORDER BY attribute, surface, metric"""),
        "## Braking overlap",
        "Positive fractions show how much stopping-distance benefit handling or off-road "
        "provides relative to a braking point. Different sweeps have different fixed donors.",
        table(db, """SELECT attribute, surface, mean_saved, brake_point_saved,
                     fraction_of_brake_point, measured, brake_measured
                     FROM brake_overlap ORDER BY surface, attribute"""),
        "## Largest relative point-effect disparities (review candidates)",
        "Ranked by the spread in percentage points of the respective sweep controls, "
        "within each metric and surface. This is not an overall car ranking.",
        table(db, f"""SELECT attribute, surface, metric, weakest_relative_benefit,
                     strongest_relative_benefit,
                     strongest_relative_benefit - weakest_relative_benefit AS spread_pct_points
                     FROM fleet_point_spread WHERE {PRIMARY} AND cars_measured = 4
                     AND weakest_relative_benefit IS NOT NULL
                     ORDER BY spread_pct_points DESC, attribute, surface, metric LIMIT 12"""),
        "## Review priorities",
        "Investigate surface-scope deviations first. For each metric, inspect the per-car "
        "point curves and the fleet spread to find the chassis receiving unusually weak or "
        "strong upgrades. Compare factory strengths before changing a chassis. Where a "
        "threshold is unreachable, compare a lower threshold and top speed instead. "
        "Review stopping-distance overlap alongside slip and rotation; preserve useful "
        "off-road specialties. Validate proposed increments with matched legal allocations "
        "and human playtesting before promoting them.",
    ]
    return "\n\n".join(lines) + "\n"


def compare_revisions(db, baseline, folder):
    """Report matched changes, not automatic pass/fail balance decisions."""
    db.execute("""CREATE TEMP TABLE baseline_input AS SELECT *
                  FROM read_json_auto(?, maximum_object_size=33554432)""",
               [str(baseline / "summary.json")])
    settings = "schemaVersion, physicsHz, minSlipSampleSpeed, experimentsPerRow"
    previous = db.execute(f"SELECT {settings} FROM baseline_input").fetchall()
    current = db.execute(f"SELECT {settings} FROM garage_input").fetchall()
    if previous != current:
        raise ValueError("Incompatible garage measurement settings")
    mismatch = db.execute("""
        WITH old AS (
            SELECT item.car, item.surface, item.attribute, item.points, item.allocation
            FROM (SELECT unnest("rows") AS item FROM baseline_input)
        ), new AS (
            SELECT car, surface, attribute, points, allocation FROM garage_raw
        )
        SELECT count(*) FROM (
            (SELECT * FROM old EXCEPT ALL SELECT * FROM new)
            UNION ALL
            (SELECT * FROM new EXCEPT ALL SELECT * FROM old)
        )
    """).fetchone()[0]
    if mismatch:
        raise ValueError(f"Unmatched garage allocations: {mismatch}")
    db.execute("CREATE TEMP TABLE baseline_curves AS SELECT * FROM read_parquet(?)",
               [str(baseline / "curves.parquet")])
    db.execute("""
        CREATE TABLE revision_changes AS
        SELECT n.car, n.surface, n.attribute, n.points, n.metric,
            o.value AS before_value, n.value AS after_value,
            n.value - o.value AS delta,
            100 * (n.value - o.value) / nullif(abs(o.value), 0) AS percent_delta,
            CASE WHEN o.value IS NULL AND n.value IS NOT NULL THEN 'newly_measured'
                 WHEN o.value IS NOT NULL AND n.value IS NULL THEN 'no_longer_measured'
                 WHEN abs(n.value - o.value) > 1e-6 THEN 'changed'
                 ELSE 'unchanged' END AS status
        FROM curves n JOIN baseline_curves o USING (car, surface, attribute, points, metric)
    """)
    expected = db.execute("SELECT count(*) FROM curves").fetchone()[0]
    actual = db.execute("""SELECT count(*), count(DISTINCT (car, surface, attribute, points, metric))
                           FROM revision_changes""").fetchone()
    if actual != (expected, expected):
        raise ValueError(f"Incomplete or duplicated baseline metrics: {actual}")
    db.table("revision_changes").write_parquet(str(folder / "revision_changes.parquet"), compression="zstd")
    old_revision = db.execute("SELECT revision FROM baseline_input").fetchone()[0]
    return "\n\n".join([
        "## Matched revision comparison",
        f"Baseline: {old_revision}. Absolute reporting tolerance: 0.000001 in each metric's units. "
        "Changes are diagnostic: intended changes are not regressions automatically.",
        table(db, """SELECT metric, status, count(*) AS measurements,
                     max(abs(delta)) AS largest_absolute_change
                     FROM revision_changes GROUP BY metric, status
                     ORDER BY metric, status"""),
    ]) + "\n"


def analyze(folder, baseline=None):
    source = folder / "summary.json"
    if not source.is_file():
        raise FileNotFoundError(source)
    with TemporaryDirectory(dir=folder) as temp:
        database = Path(temp) / "garage.duckdb"
        with duckdb.connect(str(database)) as db:
            db.execute("""CREATE TABLE garage_input AS SELECT *
                          FROM read_json_auto(?, maximum_object_size=33554432)""", [str(source)])
            schema = db.execute("SELECT schemaVersion FROM garage_input").fetchall()
            if schema != [(2,)]:
                raise ValueError(f"Expected one schema-v2 garage report, got {schema}")
            db.execute("""CREATE TABLE garage_raw AS SELECT item.*
                          FROM (SELECT unnest("rows") AS item FROM garage_input)""")
            validate(db)
            db.execute(SQL.read_text(encoding="utf-8"))
            metrics = db.execute("SELECT count(*) FROM metric_definitions").fetchone()[0]
            counts = db.execute("""SELECT count(*) FROM curves
                                   WHERE previous_point IS NOT NULL""").fetchone()[0]
            if counts != 720 * metrics:
                raise ValueError(f"Incomplete marginal curves: {counts}")
            markdown = report(db)
            if baseline is not None:
                markdown += '\n' + compare_revisions(db, baseline, folder)
            for name in EXPORTS:
                db.table(name).write_parquet(str(folder / f"{name}.parquet"), compression="zstd")
        os.replace(database, folder / database.name)
    (folder / "analysis.md").write_text(markdown, encoding="utf-8")
    print(f"Garage analysis: {counts} metric-level marginal comparisons; {folder / 'analysis.md'}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--baseline", type=Path, help="Earlier schema-v2 analyzed garage result directory")
    args = parser.parse_args()
    analyze(args.directory, args.baseline)
