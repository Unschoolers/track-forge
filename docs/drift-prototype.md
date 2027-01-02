# Drift tracks and Solo runs

## Live multiplayer

In **Multiplayer → Host Race → Drift**, select a course and prepare the room. Everyone drives together with the saved timer and laps. Finish before zero with the highest banked score. See [live Drift](lan-multiplayer.md#live-drift) for tiebreaks and rematches.

## Solo Drift

Sign in or continue as a guest. Open **Tracks → Choose track**. The orange skidding car marks Drift courses. Tap **Drift** to see only saved courses and the two practice layouts, S-bend and Parking loop. Select a car, adjust its separate Drift setup with **Tune**, or change its equipped cosmetics with **Appearance**. Choose Day or Night and Clear, Thunderstorm or Snowstorm using the same controls as Race Setup, then tap **Start run**. The map is read-only here. The **Edit course** icon opens the full Track Editor with the selected car.

- The timer covers the entire course. Beat the deadline at the last gate or the end of the final lap. A zero-point finish counts. Reaching the line at zero or running out of time is a DNF.
- The result shows the banked score, elapsed time, scoring time and best slide. Scoring time counts the qualifying ticks of banked slides exactly once, regardless of the multiplier. Forfeited slides contribute nothing. A DNF shows any banked points for feedback.
- **Retry** restarts the same course and car with a fresh score and clock. **Pause → Restart Run** requests a fresh Solo verification ticket for the same car, course and tuning, even if the earlier start failed. **Setup** returns to car selection. Back returns to the course list. Touch Pause, the mapped keyboard or gamepad Pause action and Android Back pause a Solo run. Android Back resumes a paused run. **Pause → Back to course** leaves without a result.
- Solo and editor test drives use the same isolated race session. Only a valid Solo finish can set a local personal best. Both stay out of regular race history. Solo has its own local ghost and verified mastery. Editor test drives only qualify a saved draft for publication. The current account and session are checked at selection, launch, during a drive and on return. Signing out or switching players closes the previous session. Rehearsal sessions are excluded. Arcade publishing permissions are separate.

The production Phaser race scene supplies the car, camera, audio, minimap, effects and touch controls. It uses regular steering and pedal preferences. Drift replaces the standard road, off-road contact, racing objectives and timer with flat parking asphalt, a cone corridor, a points display and a deadline. Cityscape starts on a repeating parking surface. Other environments use their regular ground. The cone layer caches a bounded region around the camera on large courses, so expansion does not require a track-sized texture. In live runs, the next interior checkpoint uses the same active stripe style as Race and dims after an accepted crossing. Each new lap highlights its first checkpoint; recovery preserves the pending stripe. Start/finish remain checkered, and editor/overview markings remain static. The dynamic stripes use the actual Drift gate geometry and only redraw when the active checkpoint changes.

## Local Solo personal bests

The score under the selected car is the target for that Drift setup on this device. A higher banked score wins. For equal scores, the earlier finish wins using the unrounded crossing time. An exact tie keeps the existing record. The finish screen shows the improvement in points or time. A timeout, quit, restart or editor Play session never sets a record.

The key includes the player ID, Drift scoring revision, preset or saved course ID, route geometry and direction, lap count, time limit, car and four Drift settings. A rename keeps the best. Saving a copy starts fresh. Restoring the previous route, rules or tune brings its best back. Pedal mode, regular garage settings, environment changes, paint, zones, trees and props all keep the same record.

The setup record still stores only score and elapsed time. Lighting and weather are presentation only, don't affect grip, and don't split personal bests. Setup loads the current four targets and launch captures the active one. The result compares with storage again before writing. If a read or write fails, the run still finishes and the old record stays untouched. Clearing app or site data removes these local records.

### Personal best ghost

A positive Solo finish records a separate local ghost for the player, canonical course and car. It follows the highest recorded score across tunes, with faster elapsed time breaking ties. A new tune keeps that ghost even when it has a fresh setup record. Old score-only records have no replay, so the next scoring finish supplies the first ghost.

The next run plays the recorded poses using the usual ghost visibility preference. The PB gap compares banked points at the same elapsed time, ignores an unfinished slide and holds the ghost’s final total after it finishes. The replay uses the existing bounded pose recorder and recovery cuts. Only changes in banked points enter the score timeline. Neither ghost poses nor local scores can grant mastery.

## Verified Drift mastery and challenges

Finish before the deadline with banked points. One verified run can earn several of the five Solo stars.

1. Finish with points.
2. Bank a 2× combo. On courses with fewer than three scoring bends across all laps, drift across the finish line instead. The last tick must score. Coasting across with a pending slide does not count.
3. Stay inside the cones without using recovery.
4. Beat a previous verified Solo score with the same car on this course. Changing the tune keeps the target.
5. Score with all four cars. Blue, Red, Green and Yellow each count once.

The setup shows the skill goal before you start. The first verified score for a car sets its target. A faster tie can replace a local ghost but cannot earn the improvement star.

Weekly Cup mastery keeps its original calibration thresholds. Track mastery shows the higher of verified Solo objectives and earned Cup rank, up to five. The car badges show Solo finishes only. If the Cup rank is ahead, the star panel also shows the Solo count. Each increase in shared mastery pays the usual XP once. Older Cup stars and XP stay intact. Cup challenges still compare against Cup scores only.

Online guests and registered players can earn Solo mastery. A run needs a server-authorized start and online finish. The server verifies the actual controls, car, tune, route, laps and deadline. If submission is interrupted, the app retries the saved online finish under the same account. You can keep driving while verification is pending. Local-only runs, old personal bests, editor sessions, training, quits and timeouts grant no mastery.

A slide keeps its earned multiplier for objective credit until it banks or is lost, even when the next-bend timer expires first. Only the highest banked tier of each chain counts. This leaves the driving score, replay inputs and personal best keys unchanged.

A verified scoring finish can also progress [Daily Drift and Drift Hunter](quests.md#drift-and-arcade). The server observes banked scoring ticks in the existing replay. These repeatable quests are separate from track mastery.

## Creating and sharing tracks

Choose **Tracks → Create → New track → Circuit / Point to point → Drift → Create track**. In Creator Workshop, tap a saved course to edit it or choose a practice layout as a starting point. **Open** in the editor returns to the Workshop. In Solo, choose a course and tap **Edit course**.

- **Road** accepts a finger stroke or individual taps. Choose **Select** to move points, **Add point** to insert one on a segment, or **Erase** to remove one. Race and Drift use the same stroke sampling, live road preview, control handles, spacing on release and circuit snapping at every zoom level. The shared editor handles pan, zoom, Fit, undo and redo. Clear can be undone. Tap **Flip** to reverse direction.
- A sprint needs two distinct points and a circuit needs three. The editor and file importer both allow up to 2,000 road points, including the repeated point that closes a circuit. Oversized layouts stay editable without losing points. Switching a closed circuit to point-to-point removes the repeated start point and resets the lap count to one. Undo restores the loop. Draw in any direction and use **View → Expand 2×** to scale the layout. The usual road length budget includes the closing edge. Sprint start and finish gates must be more than 95 world units apart. Interior controls can be closer together. The validator measures distance along the route to distinguish nearby points on one bend from overlapping cone corridors. Bring the last point back to the starting point to snap a circuit closed. Incomplete or invalid strokes keep the road preview and stay editable. The editor validates on release and uses the same cones and gates as the test drive.
- In the editor menu choose Cityscape, Grass, Desert or Kids’ Room. **Textures**, **Zones** and **Props** use the shared editor tools. Switch back to an environment to restore its paint and zones. The clock and laps return when you select Road.
- Scenery is decorative. Every course uses flat street traction. Ground art, trees and props cannot slow or stop the car. Leaving the cones loses the current slide and resets its multiplier. Banked points stay safe. No barriers, obstacles, ramps, terrain edits, surface changes or alternate routes are enabled.
- Set the time limit directly in the editor from 10 to 300 seconds. Circuits also take a lap count from 1 to 10. Choose your test car in the menu and tap **Play** to try the current draft. Finishing or quitting returns to the editor with the drawing and undo history intact. All four cars use their own Drift setups and the regular pedal preference.
- The editor menu uses the same name, save, copy, review, tags and publishing controls as other tracks. Leaving with unsaved edits offers save, discard or cancel. **Save as new track** gives the copy its own ID and personal bests.

Existing private courses appear in the owner's Workshop on the original device. Opening one, racing it or canceling an edit leaves the old collection untouched. **Save track** writes that course into the owner's regular track library. The original stays on the device for recovery. A saved or deleted course stays out of the legacy list. Save the course before sharing it or publishing it. Saving never publishes a course.

Use **Share** for signed files and Nearby transfers. Recipients can race a read-only copy or use **Save as new track** to edit their own copy. The course includes its scenery, time limit and laps. Personal records, garage settings and publication evidence stay private.

For **Publish to marketplace**, save the course and finish a Solo run or editor test drive before time expires. The game stores the inputs from that finish separately on this device. The server checks them against the submitted route, car, tuning and rules. Changing the road, direction, laps or time limit requires a fresh finish. A timeout, quit or practice preset cannot qualify a course. Only a Solo run can set a personal best.

## Drift garage

Pick a car and tap **Tune** to open the shared Garage on **Drift**. Each car has 20 Drift points, with 1–10 per setting. Lower a setting to free points. You can leave points unused. **Race** has a separate 25-point budget. Switch tabs and cars without losing edits. **Reset build** restores only the current car and tab. **Save** commits all edits. Back returns to the course and prompts if anything is unsaved.

The setup lives in the same device-local, atomic player preferences as the race garage, under a separate optional key. Missing or invalid data leaves the stock profiles available. A failed save keeps the draft open. Each test drive takes a validated copy at launch, including for recoveries and retries.

| Setting | Effect of one extra point relative to 5 |
| --- | --- |
| Steering lock | 3% more normal wheel lock. Maximum countersteer stays 60°. |
| Rear grip | 8% more grip recovery as slip builds. |
| Power | 2.5% more acceleration, retaining Yellow’s low-speed torque curve. |
| Brake bite | Adds 0.05 to the initial pressure scale on a turning tap. Full braking is unchanged. |

## Boost Practice

Boost Practice is a separate, unranked Race mode. Uninterrupted boost lasts 60 physics ticks, including activation. The next 24 ticks use normal engine power while the speed ceiling tapers back to stock. This does not grant boost in scored Drift.

## Driving

Build up speed, steer into a bend and briefly tap Brake. Keep accelerating through the turn. For an S-bend, stay on the gas and steer across center into the second bend. Lift for a quicker return to grip. The recovery control puts the car back at the last accepted gate. Use **Pause → Restart test drive** for a fresh attempt.

- A short brake press in a turn initiates rear tire slip. The brake recognition window only distinguishes a tap from holding the brake. There is no slide countdown, yaw target, velocity impulse or boost. Wheelbase, rear contact speed, yaw, throttle, steering and available grip feed the existing bicycle model. Ordinary racing and Boost Practice retain their existing handling.
- Drift softens the initial brake bite on a valid turning tap and clears the remaining brake pressure on release. A sustained press still reaches full braking. Countersteering blends from the normal speed-dependent steering limit to at most 60° of wheel lock as opposing rear slip increases.
- Under power, the rear tires unload over distance. Steering, speed, throttle and measured axle slip determine how a transition feels. In the reference maneuver all four cars can cross center for about one second without a second tap. This is a calibration point. There is no one-second timer. Grip can return earlier on lift, and only actual body slip with forward progress qualifies for points.
- All environments use flat street contact everywhere. Clipping a cone triggers the [shared Race cone effect](road-decorations.md#cone-contact). The painted edges stay fixed and touching a cone costs no points. The car center must stay within one standard road width of the centerline on either side to score. Three gates and the finish span the full 144 units. The editor checks nonadjacent corridor overlap on changes. A missed gate requires returning to its approach or recovery.
- At 60 physics ticks per second, an eligible slide needs forward speed of at least 90 and absolute slip of 12–45 degrees. Only fresh progress along the correct section counts, with four ticks of lateral tolerance. Score uses duration at 100 points per second. Twelve consecutive valid ticks qualify the slide and count retroactively. Nine ineligible ticks bank it. A new bend started within 75 ticks can add 0.5×, up to 3×. Repeated steering on one bend cannot add multipliers.
- In Drift, **DRIFT** stays on while the slide has pending points, including the brief settling period. Tap Brake to trim speed inside the cones. Braking alone does not stop scoring. If the car slows too much or straightens, the points stop growing and the slide banks once settled.
- Crossing a boundary or recovering cancels pending points and resets the chain to 1×. Banked points and the progress high-water mark survive. The final swept crossing banks a qualified slide only if the required laps finish strictly before zero. A timeout is a DNF. A DNF has no finish time and earns no result outside the editor.

## Automatic acceleration

Each Drift run reads the pedal preference at launch. With auto on, `driftAutoThrottle.ts` adjusts the gas on each physics tick. All four cars launch at full throttle. As speed rises, the pedal eases off smoothly. When rear slip builds, it feeds power back in, including through steering reversals. Speed and rear slip come from the previous physics tick. The pedal has no timers, steering override, automatic braking or target speed. Power still sets acceleration in the Drift garage. Manual input, normal races and Boost Practice bypass the curve.

| Car | Taper range (simulation units/s) | Gas at upper end with grip | Gas at upper end with full rear slip |
| --- | ---: | ---: | ---: |
| Red | 175–235 | 40% | 45% |
| Blue | 200–260 | 50% | 65% |
| Green | 205–265 | 65% | 90% |
| Yellow | 275–290 | 60% | 100% |

These are curve endpoints. Yellow typically runs below the upper end, so it keeps most of its drive even on approach. The slip weight reaches full strength at the existing countersteer slip threshold.

## Reproducible checks

Run the following from the repository root.

```sh
npm run test:fast -- tests/application/driftPreview.test.ts tests/application/driftBests.test.ts tests/infrastructure/driftBestRepository.test.ts tests/domain/drift*.test.ts tests/domain/brakeTapDrift.test.ts tests/domain/vehiclePhysics.test.ts tests/infrastructure/driftCourseRepository.test.ts tests/ui/driftCourses.test.ts tests/ui/playground.test.ts
AI_BENCHMARK=1 npx vitest run qa/lanes/driftHandling.benchmark.ts qa/lanes/driftGarage.benchmark.ts --maxWorkers=1 --disableConsoleIntercept
npm run qa:garage
npm run qa:menus -- --screens drift-new,drift-picker,drift-only,drift-workshop,drift-filters,drift-blank,drift-drawing,drift,drift-solo,drift-finish,drift-timeout,drift-pause
npm run qa:owner -- --drift
```

Steering lock, tap recognition, drive retention, rear grip recovery and yaw damping live in `src/domain/race/driftTuning.ts`. The test drive resolves the car and Drift build once in `driftCalibration.ts`. The garage benchmark applies identical fixed inputs and separately reports adaptive steering policies. Only finishes with no boundary or attachment losses qualify. The best score per setup may use different inputs. Compare the matched deltas for a given driving policy before attributing gains to a setup. The underlying tire solver and stock chassis remain shared.

The garage benchmark also prints `DRIFT_AUTO` rows. It runs the same feedback drivers with the previous full automatic pedal and the new pedal, overriding any manual lift in both runs. Each car gets six setups, both directions and two courses, with seven circuit drivers and ten sprint drivers per setup and direction. This gives 204 paired attempts per car. A scoring finish requires positive banked points, an on-time finish and zero ticks outside the cones or detached from the course. These controlled trials measure how forgiving the pedal is across different lines. They do not predict human win rates.

The first-turn regression varies the brake tap position from 230 to 330 units after the start in ten-unit steps. Each run brakes for six ticks at full steering lock, then must stay in a slide inside the cones throughout the next second. Red uses 6/4/7/3, and the other cars use the default setup.

The reference turn starts at speed 200 on flat street with six ticks of braking and full steering. After release, hold steering and full throttle for two seconds. The table shows absolute body slip at that point. Wheel lock and body slip are different measurements.

| Stock car | Initial preview (7c4cf6d) | Powered Drift |
| --- | ---: | ---: |
| Blue | 21.45° | 37.90° |
| Red | 20.03° | 36.70° |
| Green | 20.96° | 40.55° |
| Yellow | 18.67° | 37.43° |

Yellow models its low-speed torque with a speed-dependent drive curve during sliding contact. At half its forward speed limit the engine contributes 45% more drive force at the same throttle. The extra pull fades to zero at the limit. Throttle, brake and tire forces still determine motion. The launch, ordinary races and score rules are unchanged. The Yellow sprint regression links the hairpin at 2× and finishes with 1,073 points at all three presentation rates.

The opt-in handling benchmark also logs a powered switch, partial steering and a throttle step from 60% to full during a lower-speed slide. The shared Blue inputs in `tests/fixtures/driftInputs.ts` link both halves of the S with one tap and use a fresh tap for the hairpin. The sprint and two-lap circuit run at simulated 30, 60 and 120 Hz presentation. These checks establish repeatability across rendering schedules.

For hardware validation, compare matched normal and Drift runs on Galaxy S25 at Medium. Record cold load, p95 and p99 frame times, memory and sustained frame rate after thermal warmup. Check touch input and minimap clearance in both orientations. For isolated handling experiments, run `npm run dev` and open [/qa/visual/drift/](/qa/visual/drift/). That standalone Canvas 2D lab cannot predict Phaser performance.

File sharing, Nearby track transfer and Marketplace publication are independent of ghost challenges and multiplayer race rooms. Drift Cup verification remains separate from creator publication.

## Per-course reference scores

Run `npm run qa:drift:reference` to sample both built-in courses. Use `npm run qa:drift:reference -- --input courses.json --out reference.json` for a normalized Drift layout or a private Drift collection. Output requires a new path. Keep private inputs and generated reports outside source control.

Each course runs the same ten feedback drivers under manual and automatic acceleration for each of the four stock builds. The simulator uses the game’s fixed-step Drift solver, course gates, deadline and banking rules. A trial counts only if it finishes with points and stays attached and inside the cones throughout. The reference is the median of qualifying trials. Require three distinct successful driving profiles, even when both pedal modes finish. Inspect the range and sample counts before comparing cars. A missing reference means the drivers need more coverage.

The JSON includes the source revision, course fingerprint, car setup, per-trial finish ticks, gate count, score, braking and exclusion counts. Re-run for changed geometry, direction, laps, time limits, physics, driver policies or scoring. Scenery and names do not affect the fingerprint. These offline results have no effect on live scores, personal bests or Cup rankings.

### Compare tuning across courses

Run `npm run qa:drift:reference -- --tune --workers 8 --out tuning.json` for the complete Garage sweep. The same `--input` formats work here. Use `--builds 32` for a quick sample. Workers default to four and accept 1–8. A full run uses all 4,005 legal allocations per car, including unspent points. Samples start at 5/5/5/5 and progressively fill gaps in the four Garage settings.

1. Screen each build with the ten existing drivers under both pedal modes. On an exact preset also replay the existing timed lines with every car and setup. These traces contribute only to the observed peaks.
2. Advance up to 160 builds including stock, strong averages, peak runs and cross-course compromises. Add up to 160 more from the spread sample. Rank these on 24 new driver variations under both pedal modes. Count a failed, off-course, detached or scoreless run as zero in these offline averages.
3. Choose a specialist per course and pedal mode, one specialist across both modes per course and one locked setup per car across all courses. For a locked setup, average the fraction of the car’s best eligible mean on each course. Each course carries equal weight. Require scoring finishes from at least three distinct drivers per course, counting a driver once across modes. Missing recommendations are null.
4. Freeze choices and compare them with stock on 48 held-out variations of the same driver styles, each under both pedal modes. Read `validation` for points per attempt, qualifying counts, clean medians and the raw score vectors in driver order. Identical picks share one retest. Read `peaks` and `stockPeaks` for the best clean discovery runs. No validation scores feed back into selection.

The sweep stops invalid runs early. The stock reference command continues to record full diagnostics. Peaks describe the tested inputs. Other lines may score higher. Driver variation measures sensitivity to controls. It does not estimate the player population. Recalibrate per course and check held-out scores before proposing Cup targets.

### Discover clean scoring lines and prepare a Drift Cup

Run a bounded offline search for one featured car and one legal Garage build:

```sh
npm run qa:drift:calibrate -- --car blue --build 1/10/3/6 --budget 512 --out /path/to/calibration.json
```

The default inputs are the two built-in courses. `--input` accepts exactly the same private layout/collection JSON as the reference study. A budget is **per course and pedal mode** (1–2,000 attempts), including seeds and failed candidates; use 256 or more for discovery, not the 1-attempt smoke test. The selected build is frozen across the collection. The output file must not exist.

The optimizer maximizes actual banked points; fractional finish time breaks ties. It searches requested steering, binary accelerator and brake sequences independently for manual and automatic acceleration, using existing feedback drivers and exact-match preset traces only as seeds. Deterministic coarse/fine edits reuse immutable solver checkpoints. Periodic exploration retains a further-progressing clean prefix and switches feedback policies when no scoring finish has been found. No track-specific optimization logic is required for custom courses. The best witness is always replayed from GO against the actual solver and must remain inside the cones, attached, score positive points and finish before the deadline. This policy is stricter than the private game's recovery rules and does not change gameplay.

The report records the best known clean line, its exact inputs, points, fractional finish tick, accepted gates, seed baseline, budget and convergence. It binds the ordered geometry and rules to the chosen car, build, pedal modes, rules schema and source revision (including local solver/optimizer edits). A peak is an **attained lower bound on the best possible score**, not a theoretical maximum or necessarily a repeatable player target.

After selection, twelve fixed, previously unused perturbations independently shift steering gain, steering bias or brake timing. Failed or non-scoring attempts count as zero; the original input stream is not extended. The all-attempt mean and clean-finish count measure sensitivity of this open-loop witness, not player ability or population success rate. Neither perturbations nor player results change the selected peak.

Cup Studio → Drift Studio imports a calibration report or a previously exported private Drift draft. A worker verifies the exact winning inputs and all twelve perturbations, rejects stale geometry/rules or incorrect replay evidence, and derives the visual trajectory from the replay itself (never from submitted poses). Choose and reorder rounds, name the Cup and export the private draft with the featured car, fixed allocation, round layouts and evidence intact. The readiness text describes only reproducible clean lines per pedal mode; it does not imply publication eligibility.

For competition, [create a mixed Weekly Cup in Studio](weekly-cup-authoring.md#mixed-weekly-cup-in-studio). The owner can export the current course from the Drift editor or import a report into the lineup picker. The game's ordinary private bests stay on this device. Studio recalibrates the selected course with the featured stock car and the server independently replays both rounds. A standalone Drift report cannot authorize a ranking, reward or publication.

Race and Drift share the bounded control search in `src/application/calibration/lineSearch.ts`. Drift Studio shows per-round and overall replay progress. To accommodate fractional arithmetic across JavaScript runtimes, private import accepts a finish difference of at most 1e-9 tick within the same ending tick. Points, gates and the other evidence checks still apply. This tolerance is confined to private calibration evidence.
