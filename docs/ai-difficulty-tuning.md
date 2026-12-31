# AI difficulty tuning: Hard first

**Rule for all cars, including Green and Red:** calibrate the fastest reliable and
physically legal **Hard** AI first. Treat that as the reference driving policy;
Normal and Easy are deliberately slower, more forgiving variants, **not**
separately optimized racing controllers. A good Normal lap never compensates
for a broken or uncompetitive Hard lap.

## Calibration sequence

1. Replay the actual human race and inspect corner entry, exit speed, brake
   pressure/frames, lateral slip, off-road time, gate events and finish time.
   Compare like-for-like **car, track revision, handling, laps and starting
   conditions**. Keep the replay as evidence, not as an AI steering script.
2. Simulate **Hard first**, multiple deterministic seeds, on the same full
   track and several regression courses. Correct excessive braking or poor
   driving lines without bypassing real tire friction, vehicle limits, curbs,
   water, collisions, checkpoints or recovery rules. Require valid finishes
   with no avoidable automatic recoveries.
3. Only after Hard is stable, derive **Normal** and **Easy** from the same
   driving/controller foundation, using the existing difficulty policy's
   speed/corner safety margins, mistake rate and overtaking caution.
   Lower difficulty must not have superior driving or hidden grip/engine
   advantages; any minor steering-safety differences must preserve
   **Hard faster than Normal faster than Easy**, with at least 1% longer
   finish time at each adjacent slower difficulty in comparable races.
   `Normal >= Hard × 1.01` and `Easy >= Normal × 1.01`.
4. Re-run the full deterministic race tests with identical seeds, grid
   composition and physics for each difficulty. Inspect individual-car
   finish times, not just field averages, and make sure a tuned Normal
   cannot mask Hard regressions. Preserve other cars' handling identities.

## Green on Kids room: explicit regression contract

- **Source:** `tests/fixtures/kidsRoomAi.trackforge.json` captures the
  mixed street/dirt/ice circuit from the creator's race. The latest human
  Green Arcade best is **1:08.883** for two laps (2026-11-23), improved from
  **1:11.383**. Other Kids Room human records include Blue **1:19.967**,
  Red **1:22.100**, and Yellow **1:12.117**. These are live four-car races,
  not directly identical to solo AI benchmarks.
- Green is a **cornering/grip specialist**. Its quick yaw response can justify
  a higher *planned* apex speed on sufficiently grippy street and dirt; ice
  remains low-grip. Actual tire friction and car specifications never change
  by difficulty or because an AI is driving.
- Test Green as an AI rival with Red occupying the player slot on **Hard,
  Normal and Easy**. For each fixed seed, require clean full-race finishes.
  Enforce the same minimum 1% adjacent gap for each car and seed on the
  separate matched solo benchmarks;
  the full-field grids can differ across difficulties.
- The existing Normal competitiveness check remains independently enforced:
  Green Normal must finish within ten seconds of the 1:12.900 personal best
  on the two seeded Kids room runs. Hard's correctness is **also** mandatory.
- Run `tests/domain/kidsRoomAiPace.test.ts`,
  `tests/domain/aiDifficultyPolicy.test.ts`,
  `tests/domain/emileHardRace.test.ts`, and lane/official-course QA.
  A win on this one circuit is not proof that every course improved.

## Individual car driving profiles

The common physics engine, collision safety, gates, recovery, traffic rules and
corner geometry remain shared. Arcade Hard **steering and planning policy**
lives in `src/domain/race/ai/aiCarDrivingProfiles.ts` and is independently
adjustable per car (steering reaction, gain, preview, safe corner-speed reserve).
Do not put AI-only handling, grip, engine, or brake multipliers in these
profiles. Treat these as driver decisions, not a second vehicle physics model.

- **Red — pavement racer:** preserve clean straight-line pace and exploit
  genuine high service-brake capacity, but avoid aggressive low-grip
  corner entry; verify dirt and ice separately.
- **Green — corner specialist:** exploit actual yaw response and mixed-surface
  grip with a longer preview and controlled pursuit shortening near road edges.
  An unguarded edge pursuit was fast in solo runs but caused two off-road
  recoveries in traffic; keep real-traffic safety and tire-force validation.
- **Blue — balanced:** steering gain helps Kids Room but can regress Pine
  Hairpins. Prefer well-timed preview over globally aggressive steering.
- **Yellow — heavy off-road:** optimize turn anticipation and steering response
  to retain momentum on dirt and ice; still obey real mass and tire grip.

Calibrate every proposed per-car policy on **Kids Room and Pine Hairpins** with
fixed seeds, plus official circuits and lane QA. A faster Kids Room time alone
must never excuse a slower/unsafe Pine Hairpins run.

Frozen 12-cell baseline: `qa/benchmarks/kidsRoomAiBaseline.json`. For each PR,
report the new 4 × 3 matrix and **Hard vs. creator best** for every car,
marking comparisons between solo AI and four-car human races as approximate.
The frozen baseline recorded Blue and Green Hard slower than Normal; PR #272
corrected that ordering. Preserve it on every new benchmark, not just one car.

## Implementation landmarks

- `src/domain/race/ai/cornerSpeed.ts`: speed prediction based on actual
  chassis response, grip, surface and braking distances; **do not** add
  track-specific, AI-only speed/physics boosts.
- `src/domain/race/ai/difficultyPolicy.ts`: difficulty-specific corner
  reserves, with **Hard as the pace reference**.
- `src/domain/race/ai/aiDriver.ts`: shared corner tactics; difficulty still
  affects safety, traffic and mistakes.
- `tests/domain/kidsRoomAiPace.test.ts`: source-replay-based pace and
  all-three-difficulty Green ordering.

When an AI change is proposed, the PR must report **Hard first**: finish
times, recoveries, performance and difficulty ordering, followed by Normal
and Easy. If Hard regresses, fix it before declaring the change complete.

## Blue ice handling — December 9, 2026

The owner approved promoting the isolated ice-grip candidate for Blue. Ice terrain grip increases from 1 to 1.09; the ice service-brake multiplier is compensated from 1.7824 to 1.635229357798165 to preserve its existing stopping target. Asphalt braking, engine, and other cars are unchanged. The Garage Physics Lab measured high-speed coasting turn radius 179.429 → 170.825 units, mean corner slip 0.901° → 0.791°, and unchanged straight speed, acceleration and ice stopping distance (239.495 units in the lab). All 62 focused physical contracts passed.

The experimental combined AI recalibration (including Red and Blue driver-policy candidates) was rejected: eight of 120 matched comparisons reported new Blue recovery events in Meadow Loop traffic. This does not establish whether the physical change alone caused those events. No experimental AI policy is promoted here; the standard matched-physics and race safety checks remain mandatory. Do not relax recovery gates. Evidence: [experiment run 48427719277](https://github.com/Unschoolers/track-forge/actions/runs/48427719277).

## Reproduce a Race line search

```sh
npm run qa:race:lines -- --input A.trackforge --input B.trackforge --car blue --laps 1 --budget 96 --goal best --out results.json
```

Use `--goal finish` to measure the time to a first clean finish. Use `best` to spend the full budget (1–2,000 attempts per round). The CLI accepts signed and unsigned exports, freezes each course, and replays the winning inputs through the local Cup verifier. Online certification in Cup Studio is required for publication.

Race and Drift share a deterministic search loop and control edits. For Race the Hard driver proposes controls for a stock solo player and the search minimizes elapsed time. Drift optimizes banked points and breaks ties by finish time. Checkpoints restore steering memory as well as the car. Replay from GO checks that reusing prefixes preserved the result. The best time observed within a budget is an upper bound on the fastest achievable time.

Compare runs with the same car, tracks, laps and budget. Report elapsed time, attempts per second, simulated and reused ticks, unchanged edits skipped and verified times. Simulated seconds per wall second and speedup over a previous implementation measure different things. Steering perturbation experiments remain QA-only. In-race AI and gameplay physics are unchanged.
