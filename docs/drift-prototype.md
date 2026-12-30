# Drift test drive

Run `npm run dev` and open [/qa/visual/drift/](/qa/visual/drift/). This is an in-memory experiment. The retail menu, track file format, saved runs, AI, rewards, network protocols, and verification versions are unchanged.

Drag a point to move the cone corridor. The orange point marks the start. Switch between a 25-second sprint with an S-bend and a tightening hairpin, or two laps in 45 seconds. Reset restores just the selected layout. Both permit all four stock cars and manual or automatic acceleration. Reloading clears edits.

## Driving

Steer with the on-screen buttons or A/D. In manual mode hold Gas or W. With speed built up, steer and briefly tap Brake or Space. Keep accelerating through the turn. Unwind the steering or lift to let the tires recover. Press R or the retry arrow to start over. The smaller button by the pedals recovers to the last accepted gate. Esc or losing focus pauses the run.

- A short brake press in a turn initiates rear tire slip. The brake recognition window only distinguishes a tap from holding the brake. There is no slide countdown, yaw target, velocity impulse or boost. Wheelbase, rear contact speed, yaw, throttle, steering and available grip feed the existing bicycle model. Ordinary racing and Boost Practice retain their existing handling.
- The lot uses flat street contact everywhere. Parking stripes and cones are visual. The car center must stay within one standard road width of the centerline on either side to score. Three gates and the finish span the full 144 units. The editor checks nonadjacent corridor overlap on changes. A missed gate requires returning to its approach or recovery.
- At 60 physics ticks per second, an eligible slide needs forward speed of at least 90 and absolute slip of 12–45 degrees. Only fresh progress along the correct section counts, with four ticks of lateral tolerance. Score uses duration at 100 points per second. Twelve consecutive valid ticks qualify the slide and count retroactively. Nine ineligible ticks bank it. A new bend started within 75 ticks can add 0.5×, up to 3×. Repeated steering on one bend cannot add multipliers.
- Crossing a boundary or recovering cancels pending points and resets the chain to 1×. Banked points and the progress high-water mark survive. The final swept crossing banks a qualified slide only if the required laps finish strictly before zero. A timeout is a DNF. All runs remain local to this page.

## Reproducible checks

Run the following from the repository root.

```sh
npm run test:fast -- tests/domain/drift*.test.ts tests/domain/brakeTapDrift.test.ts tests/domain/vehiclePhysics.test.ts
AI_BENCHMARK=1 npx vitest run qa/lanes/driftHandling.benchmark.ts --maxWorkers=1
npm run qa:garage
```

The input sequences in `tests/domain/driftLayouts.test.ts` use the same paths, clock and run step as the lab. They exercise a three-bend chain under 30, 60 and 120 Hz presentation and a complete two-lap drive. They establish repeatability, not device frame rates. The opt-in handling benchmark compares actual slip and grip recovery against ordinary driving with the same controls.

Before moving into the game, compare matched normal and Drift runs on Galaxy S25 at Medium. Record cold load, p95 and p99 frame times, memory and sustained frame rate after thermal warmup. Check touch input and minimap clearance in both orientations. The lab uses the game camera, artwork, input controller, pedal controls and HUD materials in a standalone Canvas 2D view. Its cost cannot predict the production Phaser renderer.

Persistent track editing, records, ghosts, Nearby, verified Weekly Drift Cups and any verifier revision need separate review.
