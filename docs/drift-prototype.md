# Drift test drive

## In-game owner test

Sign in with the configured owner account, then open **Home → Solo → Drift**. Rehearsal, guests and other players have no entry point. The app rechecks owner access when starting and while driving. The course is a temporary editor test drive. It never enters the track library, records a ghost, submits a result or awards progression. A successful finish or a timeout returns to the course editor. **Pause → Back to editor** returns without a result.

The production Phaser race scene supplies the car, camera, audio, minimap, effects and touch controls. It uses regular steering and pedal preferences. Drift replaces the standard road, off-road contact, racing objectives and timer with flat parking asphalt, a cone corridor, a points display and a deadline. The parking texture repeats across the camera view. Course paint is baked on launch and released when the scene closes.

Drag a point to move the cone corridor. The orange point marks the start. Switch between a 25-second sprint with an S-bend and a tightening hairpin, or two laps in 45 seconds. Reset restores just the selected layout. Both permit all four stock cars and manual or automatic acceleration. Edits are temporary. Returning from a drive restores the active course and car. Closing the editor clears the draft.

## Driving

Build up speed, steer into a bend and briefly tap Brake. Keep accelerating through the turn. Unwind the steering or lift to let the tires recover. The recovery control puts the car back at the last accepted gate. Use **Pause → Restart test drive** for a fresh attempt.

- A short brake press in a turn initiates rear tire slip. The brake recognition window only distinguishes a tap from holding the brake. There is no slide countdown, yaw target, velocity impulse or boost. Wheelbase, rear contact speed, yaw, throttle, steering and available grip feed the existing bicycle model. Ordinary racing and Boost Practice retain their existing handling.
- The lot uses flat street contact everywhere. Parking stripes and cones are visual. The car center must stay within one standard road width of the centerline on either side to score. Three gates and the finish span the full 144 units. The editor checks nonadjacent corridor overlap on changes. A missed gate requires returning to its approach or recovery.
- At 60 physics ticks per second, an eligible slide needs forward speed of at least 90 and absolute slip of 12–45 degrees. Only fresh progress along the correct section counts, with four ticks of lateral tolerance. Score uses duration at 100 points per second. Twelve consecutive valid ticks qualify the slide and count retroactively. Nine ineligible ticks bank it. A new bend started within 75 ticks can add 0.5×, up to 3×. Repeated steering on one bend cannot add multipliers.
- Crossing a boundary or recovering cancels pending points and resets the chain to 1×. Banked points and the progress high-water mark survive. The final swept crossing banks a qualified slide only if the required laps finish strictly before zero. A timeout is a DNF. A DNF has no finish time and earns no result outside the editor.

## Reproducible checks

Run the following from the repository root.

```sh
npm run test:fast -- tests/application/driftPreview.test.ts tests/domain/drift*.test.ts tests/domain/brakeTapDrift.test.ts tests/domain/vehiclePhysics.test.ts
AI_BENCHMARK=1 npx vitest run qa/lanes/driftHandling.benchmark.ts --maxWorkers=1
npm run qa:garage
```

The input sequences in `tests/domain/driftLayouts.test.ts` use the same paths, clock and run step as the lab. They exercise a three-bend chain under 30, 60 and 120 Hz presentation and a complete two-lap drive. They establish repeatability, not device frame rates. The opt-in handling benchmark compares actual slip and grip recovery against ordinary driving with the same controls.

Before opening the mode to players, compare matched normal and Drift runs on Galaxy S25 at Medium. Record cold load, p95 and p99 frame times, memory and sustained frame rate after thermal warmup. Check touch input and minimap clearance in both orientations. For isolated handling experiments, run `npm run dev` and open [/qa/visual/drift/](/qa/visual/drift/). That standalone Canvas 2D lab cannot predict Phaser performance.

Persistent track editing, records, ghosts, Nearby, verified Weekly Drift Cups and any verifier revision need separate review.
