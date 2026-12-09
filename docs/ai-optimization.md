# Offline AI Optimization Lab — implementation plan

Status: all five phases implemented; one measured Green Hard improvement
promoted after multi-track/multi-seed offline study. All final CI gates must pass
before merge. No unattended production changes.

## Problem and constraints

The creator's reverse Desert sand replay exposed inefficient AI lap times.
A Green-only experiment briefly improved solo times but **failed** the existing
Kids Room full-field recovery test; it was closed unmerged in PR #275.
Do not optimize only one track, accept a recovery regression, weaken a test,
or imitate the player's exact inputs.

Physics remains 60 Hz and identical across players and AI. No course-name/id
branches in production AI. Driver profiles change *decisions*, never tire forces.

## Architecture and phases

1. **Diagnostic contract**: versioned tabular `runs`, `events`, `telemetry`.
   `qa/optimization/records.mjs` projects actual `runLaneCheck` results.
   JSONL is the durable interchange; optional Python DuckDB converter writes
   columnar Parquet after an experiment batch. Detailed telemetry is opt-in.
2. **Headless execution**: reuse the existing deterministic `runLaneCheck`
   through a small Node worker-thread pool; reuse road geometry per worker.
   Tasks identified by car, profile, scenario, seed, mode and difficulty.
   Worker exceptions must reject the study, not be counted as slow laps.
3. **Bounded search**: generate plausible, car-specific *driving-policy* variants,
   first cheap solo screening, then real traffic / multiple seeds / held-out
   tracks. Never optimize physical car parameters. Rank matched relative lap
   improvements with explicit maximum per-track regressions; safety is a gate,
   not a weighted preference.
4. **CI + regressions**: existing Kids Room Hard race, Pine Hairpins,
   official routes, all four cars and lane checks; record before/after
   matrices with distinct solo and traffic columns. No automated production
   writes, and no automatic merge.
5. **One improvement**: promote only a measured, cross-track-safe candidate
   into `aiCarDrivingProfiles.ts`; run the final CI head and merge only when
   all required checks pass. If none qualify, report that honestly.

## Analyzer data model

- `runs.jsonl`: **one vehicle per trial** with trial ID, policy ID, geometry
  fingerprint, scenario, physical car, AI driver slot, difficulty, seed, grid,
  reversed direction, start ratio, finish, recoveries and off-road duration.
- `events.jsonl`: exact-time recovery / path-jump / collision / other issues,
  with the same join keys.
- `telemetry.jsonl`: optional 10 Hz pose/line samples and, for difficulty
  comparisons, the AI's actual decision at each sample: pursuit point and
  distance, heading error, requested/applied steering, corner phase, planned
  speed, throttle/brake request and longitudinal control mode. These are
  observations of the controller, not estimates of intent from car motion.
- `summary.json`: ranked policies, rejected candidates and comparison matrix.

Parquet is for *offline analysis*, not gameplay. Convert batch results with
`python3 qa/optimization/to_parquet.py <results-folder>` after installing the
DuckDB Python package. Parquet files can be queried using
`SELECT ... FROM 'qa/results/optimization/runs.parquet'`.

## Reproducibility and validation

Tie comparisons to physics revision, exact track geometry + terrain fingerprint,
car, start ratio, direction, handling, grid, seed, and laps. Do not compare the
creator's live four-car record as if it were a matched AI-only baseline.
Never include training scenarios alone as proof of generalization.
No background process or runtime game dependency is introduced.

## First executed study (2026-11-23)

Command: `npm run qa:optimize -- --workers 2 --trials 14 --seeds 1,4331`.

- **298 fixed-step race trials / 19.749 s wall time**, two worker threads;
  JSONL output plus three ZSTD-compressed Parquet files.
- For every car, evaluate candidate driving profiles on reverse Desert sand
  and Pine Hairpins. Screen only valid finishes without forced recoveries.
- Validate survivors on Desert sand, Pine Hairpins, Kids Room and Meadow Loop,
  both seeds, solo and full traffic. Validate the tuned car as both player and
  AI rival in a hard-mode opponent grid. This last requirement caught a real
  roster issue: Hard deliberately mirrors the player's car, so Yellow only
  appears as a rival if Yellow occupies the player slot.
- One selected policy, **Green `hardEdgeAvoidanceScale: 0.4 → 0.25`**,
  improves the mean matched lap time **2.54%** across 24 same-scenario
  comparisons. No newly introduced recoveries in those matched runs.
- Desert sand Green Hard solo: **31.867 s / one recovery → 29.650 s / zero**.
  Hard Green as Red's rival: **33.750 → 30.650 s**, zero recoveries.
- Kids Room Hard solo: **71.767 → 71.150 s**. Kids Room Hard as Red rival:
  **73.333 → 73.833 s** (0.5 s slower, still zero recoveries). The optimizer
  does not conceal this traffic tradeoff. Pine Hairpins and Meadow Loop solo
  times also improve by 0.183 s and 0.583 s, respectively.
- The Yellow and Red candidates did not pass the calibration screen, and
  faster Blue candidates were rejected by traffic/safety validation. No
  unsafe "improvement" was promoted for those cars.

The proposed policy is a global Green driving profile decision, **not** a
Desert-specific lookup. `tests/domain/desertSandAiPace.test.ts` guards
the new race behavior, alongside the existing Kids Room and lane checks.

## Re-run and inspect

```sh
npm run qa:optimize:test
npm run qa:optimize -- --workers 2 --trials 14 --seeds 1,4331
# Optional offline columnar export: pip install duckdb
python3 qa/optimization/to_parquet.py qa/results/optimization
```

Inspect `qa/results/optimization/summary.json` for the complete before/after
matrix, candidate rejections and per-track details. The CI workflow uploads
summary/JSONL/Parquet files together as a downloadable artifact.
If the physics, road compilation or AI profiles change, **run new experiments**;
do not compare different physics revisions as if equivalent.

## Independent driving line and overtaking experiments

Track Forge deliberately tests two different capabilities rather than
optimizing them with the same metric:

- **Driving** (`--focus driving`, default): each car runs alone in the real
  60 Hz simulator to tune steering, braking, corner anticipation and pace,
  then validates the candidates with rivals.
- **Passing** (`--focus passing`): a named car chases one independently
  AI-driven opponent. The deterministic two-car grid is
  `[3,0,1,2]` (car behind, rival ahead). The simulator uses real vehicle
  movement and the same engine/collisions, never a stationary test obstacle.
  Screen pass decisions and lane rejoining in duels, then validate the
  survivor in solo races and full-field traffic on held-out tracks/seeds.
- **Isolation**: passing decisions are in
  `src/domain/race/ai/aiCarPassingPolicies.ts`, independent from
  `aiCarDrivingProfiles.ts`. Overrides are race-local, keyed by car ID:
  changing Red's passing settings does **not** affect Yellow's solo run.
  A full-field Yellow result may still change indirectly because opponents
  physically interact; those changes belong to traffic regression checks.
- **Measurements**: `runs.jsonl` / Parquet includes
  `policy_kind`, `duel_opponent_car`, `pass_attempts` and
  `passing_seconds`. These prevent confusing a fast solo line with a
  good pass. Per-trial IDs distinguish duel, solo and full-race configurations.

Try both independent searches (each is bounded and parallel):
```sh
npm run qa:optimize -- --focus driving --workers 2 --trials 14 --seeds 1,4331
npm run qa:optimize -- --focus passing --workers 2 --trials 8 --seeds 1,4331 \
  --out qa/results/passing
python3 qa/optimization/to_parquet.py qa/results/passing
```
The passing profile defaults retain the previous live behavior across all
four cars until a measured, safe, cross-track candidate is accepted. A
candidate recommendation is **not** automatically written to production.

## Figure-eight four-colour benchmark (2026-11-23)

The actual live replay is `trackforge-race-Figure-eight-2026-11-23T19-52-49-541Z.json`.
The benchmark fixture `figureEightRaceAi.trackforge.json` preserves its 19 control
points, full water terrain, overpass structures, starting ratio and direction.
The older `figureEight.trackforge.json` has different geometry at points
11–16 and **cannot** be used for like-for-like race analysis. Cosmetic trees
and scenery are excluded from the headless lane-geometry fixture.

Hard / Arcade / forward / 2 laps / grid `[0,2,3,1]`.
Human Green 40.367 s; AI Green 41.083 s, Blue 41.917 s, Red 44.117 s.
Live AI passing durations: Green 5.35s, Blue 16.55s (2 attempts),
Red 8.30s. No automatic recoveries; Red went off pavement onto grass
briefly without resetting. The Hard player-selected Green mirror means
Yellow is absent from the exported race, not skipped from simulations.

The parallel 4-colour driving and passing studies now include
`figure-eight-replay` as a calibration scenario while keeping Kids
Room and Meadow Loop as holdout tracks. The initial study completed
396 driving and 330 passing trials, and **no candidate met the
full-field Hard safety/performance gate**. Some Blue/Green candidate
lap-time gains caused recoveries or excessive slowdowns elsewhere.

### Calibrated passing opportunities

A Yellow-versus-Green duel at equal AI pace contained zero attempts
because Green is inherently quicker. It is invalid to conclude from
such a duel that Yellow has no passing problem: in the actual Figure-eight
full-field simulation Yellow tried to pass six times, spending 24.8s
in the passing state. Passing calibration now uses a **real independently
AI-driven moving opponent** with `duelOpponentSpeedLimit = 220`, rather
than a stationary obstacle or a rival which the car cannot catch.
The speed-limit override is legal only for a duel, is race-local, and is
recorded in comparison metadata and Parquet. Full-field traffic
validation always uses real unmodified opponents.

For local replication:
```sh
npm run qa:optimize -- --focus driving --workers 2 --trials 14 --seeds 1,4331 --out qa/results/optimization
npm run qa:optimize -- --focus passing --workers 2 --trials 8 --seeds 1,4331 --out qa/results/passing
```

Note: the current Hard AI baseline produces identical outcomes for seeds
1 and 4331 on all scenario/vehicle configurations. They still independently
exercise the test harness; do not claim increased stochastic coverage
until a Hard policy actually consumes random decisions.

### Red terrain and steering physics validation

A player-facing handling adjustment adds a 40-degree low-speed steering lock to
Red, Blue and Yellow, blending back to the original steering curve by 35% of
top speed. Red retains its ice stopping-distance target and gains ice grip and
grass recovery acceleration without raising its grass speed target. Run the
existing driving and passing optimization studies after physics changes. Compare
solo and traffic times and recovery counts, without altering physical parameters
in policy optimization. The Turn fixture measures actual travel direction on ice.

### Pace regression gates

Gameplay balance tests allow 1% per-run variation relative to the frozen Kids
Room baseline and 1% tolerance for difficulty ordering on simple official tracks.
The Émile field-spread guard permits 13.5%, including one percentage point of
physics-tuning tolerance. Completion, zero-recovery gates and deterministic
physics remain strict. The optimizer reports actual time differences rather than
rounding them to these tolerances.

## AI speed-planning responsibility

`aiDriver.ts` owns perception, pursuit, passing/mistakes, steering and integration; `aiSpeedPlan.ts` owns longitudinal speed requests (corner target, braking, throttle and catch-up eligibility). Both continue to use the same per-car driving profiles and existing physical tire model. A behavior-preserving extraction must retain deterministic pace, recovery and difficulty outcomes; the optimization lab and lane checker are validation tools, not permission to retune physical handling in a refactoring PR.

## Matched difficulty decision traces

`qa:race difficulty` captures the real controller at 10 Hz while comparing the
same car, course, grid, seed and route in Normal and Hard. Section summaries
include heading error, steering demand saturation, desired-to-applied steering
lag, curve-speed target and time spent in each longitudinal mode and corner
phase. Use `--trace --json` to include the sample-by-sample values. For example:

```sh
npm run qa:race -- difficulty desert-reverse --car red \
  --normal-bonus 0.1 --normal-reserve 0.2 --json
npm run qa:race -- difficulty desert-reverse --car red \
  --normal-bonus 0.1 --normal-reserve 0.2 --trace --json
```

Each decision is aligned to the state sample at the beginning of its 0.1 second
interval. The trace is opt-in QA data only; it does not alter race state,
control decisions or saved replay format. Metrics remain sampled estimates: a
large steering request or target-speed difference identifies where to
investigate, but does not alone prove which policy term caused the time loss.

### Low-speed steering response experiment

The linear tire response below 26 game units/s is the initial comparison point. A concave response curve (`lowSpeedResponseGain: 1`) retains zero tire force at rest and the unchanged full response at 26 units/s, while preserving the per-car steering rack, grip and brake settings. This is a shared physics experiment, not an AI profile override. Run isolated vehicle dynamics tests and the existing four-car driving/passing studies; compare matched solo and traffic baselines across physics revisions before promoting any change. Do not relax existing recovery, braking, or difficulty gates.

### Physics regression and AI optimization acceptance

The matched physics regression workflow compares the base and proposed revision with the same harness, fixtures, seeds, cars and scenario settings. It requires comparable, complete and valid results. A new recovery for any driver, a lost finish, a simulation error or invalid data fails the check. Existing recovery debt is reported and may not increase. The regular component and race tests remain responsible for braking, grip, fixed-step behavior, ramps, gravity and other physical invariants.

A physics change does not have to improve AI lap times. The report retains every matched time difference and emits a review warning for a slowdown beyond the larger of one second or 2% of that trial's baseline finish time. This threshold is an initial diagnostic heuristic, not a measured boundary for good handling. Review the reported pace changes alongside the intended player experience; a passing warning is not proof that handling feels good. A PR labeled `behavior-preserving` additionally requires identical recorded output, including telemetry. Neither warnings nor classification can override a safety failure.

The AI optimization lab remains the tool for improving car-specific AI times. Its candidate selection still requires measurable pace or recovery benefit and continues to reject safety regressions. The matched physics check does not decide whether an AI candidate should be promoted. Use the relevant seeded scenarios, lane checks and the existing AI tuning process before shipping AI changes.

### Shared-framework pace baseline (PR #313)

Owner-approved temporary performance debt is tracked in [#314](https://github.com/Unschoolers/track-forge/issues/314). Émile's Blue mirror still beats the ghost but is stamped at the measured 1853 simulation ticks (30.8833 s), rather than the desired 30.633 s. The measured Medium-to-Easy gap is 2.916%, with a temporary 2.91% floor; the 3% target remains documented and the Hard-to-Medium requirement is unchanged. The test logs outstanding target misses; no test is skipped. The matched Red review remains limited to the two approved trials. Restore the original targets through cross-track car tuning. [#315](https://github.com/Unschoolers/track-forge/issues/315) tracks the separate expanded Hairpin recovery/timeout failures, which are not timing exemptions. The required lane and optimization gates remain unchanged; the experimental matrix remains strict.

## Four-car balance study

```sh
npm run qa:optimize -- --focus balance
npm run qa:optimize -- --focus balance --tune --trials 14
npm run qa:optimize -- --focus balance --tune --holdout-track /path/to/circuit.trackforge.json
```

The six flat scenarios combine two compact layouts with street, dirt and ice.
Each car runs two laps solo on Hard. The report includes all six car pairings,
raw finish times, recoveries, timeouts and fingerprints. A pair's overall
percentage is the geometric mean of its time ratios, with equal weight per
scenario. A positive Red-versus-Green percentage means Red took more time.
The two default seeds produced identical baseline outcomes in this study.

Results go to `qa/results/balance/` by default. Archive each revision in a
different `--out` directory. `summary.json` includes the inputs and timings.
`baseline-results.json` is compatible with the existing matched comparison:

```sh
node qa/optimization/comparePhysics.mjs /path/to/before/summary.json /path/to/after/summary.json
```

The optional tuner evaluates equal candidate counts on the six synthetic
scenarios and checks frozen profiles both individually and together on held-out
circuits. Repeat `--holdout-track` to use explicit exports in place of the
bundled holdouts. The lane runner requires valid closed circuits. A failed
validation exits nonzero and keeps the report and diagnostic records. Player
probes exercise production acceleration, braking, and steering at common
inputs on flat surfaces. They characterize handling separately from AI pace.

The initial baseline completed all 48 runs. Red took 32.45% longer than Green
across the six scenarios, and Green took 2.12% less time than Yellow.
Red and Blue recorded 10 and 15 recoveries respectively across the two ice
scenarios per seed. Red still had the fastest player-input run on asphalt
after eight seconds of full throttle. These measurements establish the
starting point for balance decisions. No numeric acceptance thresholds have
been set for the balance study.

### Car balance adjustments

Red gains up to 18% additional asphalt grip as speed increases from 170 to
210 units/s for both player and AI handling. Red and Blue's Hard AI profiles
use more cautious ice apex targets and improved pavement driving decisions.
Red uses a dirt corner allowance. Red's Normal profile has a small corner
allowance to preserve difficulty separation after the physics change.

With the latest settings the six-course Hard solo benchmark completes all
48 runs. Fast asphalt finishes Red 28.45 s, Blue 28.93 s, Green 28.95 s,
Yellow 30.85 s. Red remains 26.60% slower than Green overall on the six
equally weighted scenarios. The two tested seeds yield identical outcomes.

### Player-stat calibration (experimental)

Every balance run now also reports 16 stock player probes (four cars × street,
dirt, ice and grass) and 320 controlled perturbations in `summary.playerSensitivity`.
The existing 60 Hz vehicle integrator is used with explicit player-only,
immutable physics overrides. Stock race callers do not supply overrides;
AI vehicles reject them. No default vehicle specs, AI profiles or UI ratings change.

The five candidate axes are max speed, engine acceleration, chassis grip,
effective service-brake traction and combined loose-surface speed/acceleration/grip. Each axis is
probed independently at -10%, -5%, +5%, +10%. These are candidate parameter
changes, not points. The report preserves raw acceleration, braking and
fixed-steering measurements and matched percentage changes. Negative stopping
distance and slip changes are not automatically equivalent to faster laps.
A 20-second straight speed is an observed measurement, not a guaranteed terminal speed.
The off-road axis must leave street probes exactly unchanged. The existing
AI lap matrix remains a separate stock benchmark, not evidence of tuned-player
lap times. CI uploads the report in the player-stat-calibration artifact.

Next: add a controller-aware race experiment with matching physical parameters
and planning (the lane simulator currently uses AI vehicles even for its focus
slot), then calibrate on diverse closed circuits and held-out tracks. Estimate
marginal lap-time value, test interactions and equal-budget extreme builds,
and choose monotonic conversion curves and default allocations only with that
evidence. Proposed 30-point budget and 1–10 bounds are not yet production rules.
Persist race-frozen player tuning separately from AI; version ghost and record
compatibility before enabling it in scored or multiplayer races. Rollback of
this diagnostic slice requires no save migration.

#### Player-input lap calibration

Run `npm run qa:optimize -- --focus balance --player-laps` to add a matched
player-only lap study. The existing Hard planner supplies steering and pedal
requests; real player brake buildup, physics, progress and recoveries remain
in charge. The planner receives the candidate's chassis and terrain for speed
prediction; its stopping-distance estimate remains approximate. No AI rival uses
player physics. All candidate laps are solo and use identical seeds and grids.

Each car/scenario gets a zero-override baseline and ten ±10% single-attribute
candidates. Six synthetic calibration circuits and three bundled validation
circuits produce 396 laps by default; explicit repeatable `--holdout-track`
arguments replace bundled validation circuits. The report separates calibration
and holdout results, retains timeouts and recovery regressions, and only emits
an aggregate gain when every matched comparison finishes without additional
recoveries. A null gain is not zero benefit. The first configured seed is used
for this Hard pilot screen; the existing stock AI matrix retains all seeds.
These are measurements of one automated pilot, not human lap-time guarantees.
No point weights, default allocations or equal-budget combinations are promoted
until the pilot reliability and marginal effects have been reviewed.

**First lap study (PR #481, run 46170417403):** all 396 runs finished;
355/360 matched comparisons had no additional recovery. A 10% raw brake-force
increase produced zero mean calibration improvement for Blue and Yellow.
The integrator caps brake force by available longitudinal grip before applying
the service-brake traction multiplier. Replace the experimental braking axis
with that multiplier (sensitivity report schema 2), and verify shorter
straight-line stopping distance for every car without changing acceleration.
This is a candidate-only change, not a change to stock braking or AI tuning.
Red and Blue's negative speed-upgrade results also show that one fixed pilot
is not enough to price points: retune the pilot against calibration circuits
and validate its frozen choices on held-out circuits before fitting weights.

#### Bounded per-build pilot search

Use `--player-laps --tune-player-pilot --trials 6` to repeat the sensitivity
study with independent pilot optimization for each stock/perturbed build.
The existing bounded candidate generator and matched recovery/timing scorer
are reused, with the same number of trials for each build. Select only on
synthetic calibration circuits; run the selected policy once on each held-out
circuit. Retain fixed-pilot results and all attempted profiles. Do not fall
back to another policy on a failed holdout. Reports label holdout rejections
and preserve comparison reasons; the diagnostic job can complete successfully
while a proposed pilot is rejected. No production driver profile is changed.
The search remains limited and the 30-point conversion is still uncalibrated.

#### Player diagnostic contract

The first per-build search (#483, workflow 46171025504) executed but selected
zero profiles and rejected all 44 holdout validations with simulation error
events. The lane monitor had been applying AI planned-lane bounds to the
player's measured lateral position when no AI lane plan exists. Restrict that
specific invariant to actual AI plans; continue recording player off-road
exposure and all invalid-state, path-jump, recovery and timeout findings.
Publish per-code error counts for baseline and selected trials in the pilot
validation output so any remaining rejection can be diagnosed without
weakening the scorer. Re-run the search before deriving upgrade prices.

#### Road support vs. race progress

Run 46171476073 completed 396 selected laps, but 33/44 builds failed holdout
validation and only nine selected a new pilot. Remaining errors were
path-jumps. The engine explicitly records unrelated-arm support reacquisition
separately from checkpoint progress. The monitor now reports a distinct
warning only when a new anchor matches the prior sample, the reacquired
index matches the destination, actual motion is bounded, and no gate, lap
or finish is awarded. All other jumps remain errors; neither category adds
route distance to the monitor's progress accumulator. AI jump checks and
scoring gates remain intact. Publish exact player jump context and per-track
examples for the stock builds; use the next run to distinguish residual
projection problems from pilot errors. Do not infer a successful calibration
until the new evidence is available.

#### Local nearest-road projections

Run 46172486811 still rejected 33 of 44 builds. The first stock-build examples
show 7–12 sample switches (41–72 road units), with only 1–4 units of physical
motion and unchanged lap/gate state. These are within the engine's player
route search window, not distant-arm reacquisitions. The new classifier
replays the bounded support query and checks both sample distances, bounded
body motion and unchanged timing/recovery state. A verified local projection
is logged as a warning and never credited as distance; inconsistent jumps
remain errors. AI checks remain unchanged. Sensitivity schema 3 rejects
comparisons with any non-recovery error on either side. CI must rerun the
pilot study before these data can support point prices.

### CI scope for cloud authentication changes

The AI optimization and matched-physics workflows exclude only the two cloud authentication/inventory transport modules (`src/application/progression/cloudProgress.ts` and `src/infrastructure/auth/nativeCloudProgress.ts`) from their otherwise conservative source-path triggers. Neither is imported by the simulation harness or race engine. Mixed changes touching racing code, fixtures, or optimization tooling still trigger the existing studies. API checks, game build, unit tests, and mobile gameplay QA remain unchanged. Manual AI optimization dispatch remains available. Revisit these exclusions if either transport becomes a simulator dependency.


## Garage Physics Lab (current player garage study)

`npm run qa:garage` runs the production player physics adapter at 60 Hz on an
isolated flat plane. In Actions, choose `garage` for the standalone study;
`balance` runs stock AI balance and the garage matrix as separate jobs. The
old optional `--player-laps --tune-player-pilot` diagnostic remains available
for investigating automated pilot behavior, but no longer runs garage builds
or determines garage point values. Stock AI gates are unchanged.

The matrix covers every car, street/dirt/ice/grass and all ten values of each
attribute, plus the true factory build. For a legal single-attribute sweep,
other attributes stay fixed at 3/4/4/4 throughout that sweep. The factory
25-point budget cannot support a 10/5/5/5/5 test; compare adjacent values in
the same sweep, not different donor configurations. No physics parameters,
garage mapping, save format or runtime UI change in this experiment.

Eight controlled experiments per row: 20s straight throttle (max/final speed,
time to 50/100/150); straight and turning brakes at 80/170 units/s (up to
12s, actual stopping distance/time, signed/net and absolute rotation,
lateral displacement, slip); 5s fixed 0.65 steering at 50/150 units/s without
throttle; and 150-unit/s street entry onto the destination with throttle,
sampled at 1/3/5s. Dirt and ice are on-road in steady-state tests; entry onto
loose surfaces is off-road. Street entry is the control. Grass is off-road.
Turning radius is an effective path-length/absolute-heading-change proxy,
not a fitted tire trajectory; interpret alongside slip and speed loss.
Unreached speed thresholds and invalid radii are null, and incomplete stops
are flagged, not treated as stopping distances. Every step rejects nonfinite
state. Raw rotation is unwrapped across ticks in degrees. Schema v2 measures slip only
at speed ≥10 units/s; peak and mean are null if no samples qualify. Near-stop
rotation is still measured independently. Do not mix schema-v1 slip statistics
with schema-v2 results.

The JSON artifact records the commit, active garage revision, 816 rows,
6,528 experiments, adjacent-point differences, startup and execution timing.
No AI, recovery, gates, traffic, or lap timing is involved. This is a physical
characterization, not a measure of fun or an automatic balance optimizer.
Compare its observed runtime to the historical pilot workflow rather than
assuming a speedup. Full production regression checks remain mandatory.

### DuckDB analysis and revision diagnostics

After `npm run qa:garage`, run:

```sh
python3 -m pip install 'duckdb>=1.4,<2'
python3 qa/optimization/analyze_garage.py qa/results/garage-physics
```

CI runs this automatically and publishes analysis.md in its job summary.
The artifact includes a portable garage.duckdb, raw summary.json and Parquet
tables for factory comparisons, per-car point curves, fleet spread, marginal
effects by point, surface scope and braking overlap. SQL lives in
qa/optimization/garage-analysis.sql. No DuckDB dependency ships in the game.

Use the same surface and metric to compare cars; relative point effectiveness
uses the point-five control of the same legal sweep. Raw changes retain units,
sample counts and unreachable values. Rotation and effective turn radius are
not scored alone. There is no weighted overall balance score or automatic
physics change. Use the evidence to prioritize chassis and point calibration
while preserving distinct car specialties.

For revision comparison, retain a previous schema-v2 analysis folder:

```sh
python3 qa/optimization/analyze_garage.py qa/results/garage-physics --baseline path/to/previous
```

The comparison validates matching measurement settings and allocations, reports
every changed, unchanged, newly measured or no-longer-measured metric, and
exports revision_changes.parquet. It uses an absolute reporting tolerance of
1e-6, not a gameplay acceptance threshold. Intentional tuning changes need
review, not automatic rejection. Baseline selection is explicit; a schema
change requires regenerating both datasets with a compatible harness.
Future CI regression gates should use approved metric-specific tolerances and
keep stock AI and human-playtesting contracts separate.

## Current CI layout

The Frontend workflow automatically runs deterministic lane and matched-physics regression checks on relevant PRs. Expensive candidate tuning (optimization, passing, jumps, balance) is now explicitly selected in AI & Physics Lab, not triggered by unrelated changes. Lab also exposes lane telemetry, reliability, fast experiment and Hard AI diagnostics. Run relevant seeded optimization before promoting improvements to car times. The former separate workflow names above describe historical runs.
