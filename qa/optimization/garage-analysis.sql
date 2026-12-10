-- Raw nested source is retained in garage_raw; flatten measurements for SQL.
CREATE TABLE measurements AS
SELECT car, surface, attribute, points, allocation,
    probe.straight.maxSpeed AS max_speed,
    probe.straight.secondsToSpeed[1] AS time_to_50,
    probe.straight.secondsToSpeed[2] AS time_to_100,
    probe.straight.secondsToSpeed[3] AS time_to_150,
    CASE WHEN probe.braking.low.stopped THEN probe.braking.low.distance END AS low_stop_distance,
    CASE WHEN probe.braking.high.stopped THEN probe.braking.high.distance END AS high_stop_distance,
    CASE WHEN probe.braking.high.stopped THEN probe.braking.high.seconds END AS high_stop_seconds,
    abs(probe.brakeTurn.high.finalRotationDegrees) AS brake_turn_rotation,
    probe.brakeTurn.high.peakSlipDegrees AS brake_turn_peak_slip,
    probe.brakeTurn.high.meanSlipDegrees AS brake_turn_mean_slip,
    probe.handling.low.effectiveTurnRadius AS low_turn_radius,
    probe.handling.high.effectiveTurnRadius AS high_turn_radius,
    probe.handling.low.totalRotationDegrees AS low_turn_rotation,
    probe.handling.high.totalRotationDegrees AS high_turn_rotation,
    probe.handling.high.meanSlipDegrees AS high_turn_slip,
    probe.handling.high.finalSpeed AS high_turn_speed,
    probe.transition.speeds[1] AS entry_speed_1s,
    probe.transition.speeds[2] AS entry_speed_3s,
    probe.transition.speeds[3] AS entry_speed_5s
FROM garage_raw;

CREATE TABLE metric_definitions(metric VARCHAR, unit VARCHAR, benefit_direction INTEGER);
INSERT INTO metric_definitions VALUES
    ('max_speed', 'units/s', 1),
    ('time_to_50', 's', -1), ('time_to_100', 's', -1), ('time_to_150', 's', -1),
    ('low_stop_distance', 'units', -1), ('high_stop_distance', 'units', -1),
    ('high_stop_seconds', 's', -1),
    ('brake_turn_rotation', 'deg', 0),
    ('brake_turn_peak_slip', 'deg', -1), ('brake_turn_mean_slip', 'deg', -1),
    ('low_turn_radius', 'units', 0), ('high_turn_radius', 'units', 0),
    ('low_turn_rotation', 'deg', 0), ('high_turn_rotation', 'deg', 0),
    ('high_turn_slip', 'deg', -1), ('high_turn_speed', 'units/s', 1),
    ('entry_speed_1s', 'units/s', 1), ('entry_speed_3s', 'units/s', 1),
    ('entry_speed_5s', 'units/s', 1);

CREATE TABLE curves AS
WITH long_values AS (
    SELECT car, surface, attribute, points, metric, value
    FROM measurements UNPIVOT INCLUDE NULLS (
        value FOR metric IN (COLUMNS(* EXCLUDE (car, surface, attribute, points, allocation)))
    )
), sweep AS (
    SELECT *, lag(value) OVER w AS previous_value,
        lag(points) OVER w AS previous_point,
        first_value(value) OVER control AS control_value
    FROM long_values
    WINDOW w AS (PARTITION BY car, surface, attribute, metric ORDER BY points),
           control AS (PARTITION BY car, surface, attribute, metric ORDER BY abs(points - 5), points)
)
SELECT car, surface, attribute, points, metric, value, previous_value, previous_point,
    control_value, value - previous_value AS raw_delta,
    CASE WHEN d.benefit_direction <> 0 THEN (value - previous_value) * d.benefit_direction END AS benefit,
    100 * (value - control_value) / nullif(abs(control_value), 0) AS percent_from_sweep_control
FROM sweep JOIN metric_definitions d USING (metric);

CREATE TABLE factory AS SELECT * FROM measurements WHERE attribute = 'factory';

CREATE TABLE marginal_effects AS
SELECT attribute, surface, metric,
    count(*) AS comparisons, count(raw_delta) AS measured,
    count(*) FILTER (WHERE previous_value IS NULL AND value IS NOT NULL) AS newly_reached,
    count(*) FILTER (WHERE previous_value IS NOT NULL AND value IS NULL) AS newly_unreached,
    avg(raw_delta) AS mean_delta, min(raw_delta) AS min_delta, max(raw_delta) AS max_delta,
    avg(benefit) AS mean_benefit,
    count(*) FILTER (WHERE abs(raw_delta) <= 1e-6) AS unchanged,
    count(*) FILTER (WHERE benefit < -1e-6) AS adverse
FROM curves WHERE previous_point IS NOT NULL
GROUP BY attribute, surface, metric;

CREATE TABLE marginal_by_point AS
SELECT attribute, surface, metric, points,
    count(raw_delta) AS measured, avg(raw_delta) AS mean_delta,
    min(raw_delta) AS min_delta, max(raw_delta) AS max_delta
FROM curves WHERE previous_point IS NOT NULL
GROUP BY attribute, surface, metric, points;

-- Do not label rotation or radius alone a benefit; both can reward spinning.
CREATE TABLE scope_findings AS
SELECT attribute, surface, metric, comparisons, measured, mean_delta, unchanged,
    greatest(abs(min_delta), abs(max_delta)) AS largest_absolute_delta
FROM marginal_effects
WHERE (attribute = 'speed' AND surface <> 'street' AND metric = 'max_speed')
   OR (attribute = 'offroad' AND surface = 'street');

CREATE TABLE brake_overlap AS
SELECT a.attribute, a.surface, a.metric, a.mean_benefit AS mean_saved,
    b.mean_benefit AS brake_point_saved,
    a.mean_benefit / nullif(b.mean_benefit, 0) AS fraction_of_brake_point,
    a.measured, b.measured AS brake_measured
FROM marginal_effects a JOIN marginal_effects b
    ON a.surface = b.surface AND a.metric = b.metric AND b.attribute = 'braking'
WHERE a.attribute IN ('handling', 'offroad') AND a.metric = 'high_stop_distance';

-- Compare like-for-like car/surface measurements; no weighted composite score.
CREATE TABLE factory_comparison AS
SELECT c.car, c.surface, c.metric, c.value, d.unit,
    CASE WHEN d.benefit_direction <> 0 AND c.value IS NOT NULL THEN
        rank() OVER (PARTITION BY c.surface, c.metric
            ORDER BY c.value * d.benefit_direction DESC NULLS LAST) END AS surface_rank,
    min(c.value) OVER (PARTITION BY c.surface, c.metric) AS fleet_min,
    max(c.value) OVER (PARTITION BY c.surface, c.metric) AS fleet_max
FROM curves c JOIN metric_definitions d USING (metric)
WHERE c.attribute = 'factory';

CREATE TABLE car_point_effects AS
SELECT car, attribute, surface, metric,
    count(raw_delta) AS measured, count(*) AS comparisons,
    avg(raw_delta) AS mean_delta, avg(benefit) AS mean_benefit,
    avg(100 * benefit / nullif(abs(control_value), 0)) AS mean_benefit_pct_of_control,
    max(value) FILTER (WHERE points = 10) AS point_10,
    max(value) FILTER (WHERE points = 5) AS point_5,
    max(previous_value) FILTER (WHERE points = 2) AS point_1
FROM curves WHERE previous_point IS NOT NULL
GROUP BY car, attribute, surface, metric;

CREATE TABLE fleet_point_spread AS
SELECT attribute, surface, metric, count(mean_benefit) AS cars_measured,
    min(mean_benefit) AS weakest_mean_benefit,
    max(mean_benefit) AS strongest_mean_benefit,
    max(mean_benefit) - min(mean_benefit) AS absolute_spread,
    min(mean_benefit_pct_of_control) AS weakest_relative_benefit,
    max(mean_benefit_pct_of_control) AS strongest_relative_benefit
FROM car_point_effects GROUP BY attribute, surface, metric;
