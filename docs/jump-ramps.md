# Directional jump ramps

## User contract

Select **Structure → Jump** and paint a contiguous road section in the editor.
On a circuit, each painted ramp rises in the selected start direction.
Reversing the start moves the takeoff lip to the other end of that same
section. A point-to-point stage always follows the authored direction.
The 24-world-unit rise, slope based on ramp length and ordinary landing
road are unchanged. Driving back across the lip cannot launch the car.

Invalid or unsupported placements (missing approach/landing, short sections,
water on the ramp, crossing conflicts, start-grid overlap) report an explicit
race-readiness error. Surface painting removes the jump. Existing editor
section commands own history and serialization.

## Implementation boundary

- RoadStructure, track codec, path profile and stable section identity own
  authored geometry. The profile exposes both sides of the lip and avoids
  treating the discontinuity as a downhill grade.
- The deterministic 60 Hz race tick checks a finite swept forward crossing
  from grounded ramp support. The existing vertical dynamics owns flight,
  gravity and landing. Intentional launch skips bridge-fall recovery;
  ordinary lateral raised-road departures keep their existing policy.
- The direction changes the jump profile, leaving the authored sample order,
  section IDs, checkpoint indices and bridge heights intact. Lip indices
  follow travel order. Road grade keeps its authored sign until converted
  for travel. Readiness checks use the new approach, landing and grid.
- Phaser draws a shallow edge and caches the striped lip and chevrons above
  the deck texture. Only the translucent sun shadow extends onto the landing.
  The editor, race and flyover share the same marking geometry.
- Local tracks retain schema 8. Unsigned/signed jump exports use envelope
  versions 3/4; ordinary tracks keep 1/2. Older importers therefore reject
  new jump exports rather than silently flattening them. Nearby geometry
  transfer uses the same envelope selection. Do not downgrade an installed
  app with jump tracks in its local library: older local codecs do not know
  the new structure value. Export before any rollback.

## Reversing a circuit

The editor, race, publication validator and replay compiler derive direction
from the existing start flag. No saved points or replay inputs are rewritten.
The verifier build generates a new physics digest. Keep existing Cup sessions
on their pinned verifier. A rollback restores the previous restriction on
reversed jump courses, so keep compatible clients and verifiers available
for any attempts already started on those courses.

Run `tests/domain/reverseJumps.test.ts`, `tests/phaser/jumpPresentation.test.ts`,
`tests/application/compiledReplayTracks.test.ts` and the API publication tests.
For a local track, `npm run qa:lanes -- --track path/to/track.json --direction both`
compiles a separate path for each direction.

## Verification and release gate

Run focused domain/component tests, the full verify gate, native/mobile
verification, and the existing optimizer against both jump and ordinary
holdout tracks:

```sh
npm run qa:optimize -- --workers 2 --trials 14 --seeds 1,4331 --scenarios jump-straight,jump-gravel,pine-hairpins,meadow-loop --out qa/results/jump-optimization
npm run verify
npm run qa:mobile
```

The AI optimization workflow runs that study separately from the matched
legacy-physics baseline so an older engine never receives a jump fixture.
Inspect every car's matched pace, recovery and finish metrics before promoting
any driving-policy changes. Then verify Easy/Normal/Hard ordering and real
Android flight/readability. No speed cheats or track-specific production AI.

PR #459 was merged after its CI completed. The Hard optimizer artifact from
run 45955565749 (artifact 15178542803) contains 252 simulation trials, with
no recommended policy change. All four cars completed the two solo fixtures
without recovery. Red's traffic runs included off-road recovery after the
jump section; this does not establish a jump-specific cause. No production
profile change is justified by these results.

## Phase 2: verify actual flight and pace

```sh
node qa/optimization/jump-flight-matrix.mjs qa/results/jump-optimization
```

The matrix observes the real simulation at every 60 Hz tick (not a sampled
trace that can miss the launch flag). Both jump fixtures exercise all four
cars, all three difficulties, two seeds, solo and traffic. It records actual
launch count, landing count, peak height, flight duration, takeoff speed,
recovery and finish time. Solo traversal must complete both laps with one
intentional flight and landing per authored lip per lap. Any recovery or
bridge-fall timer during intentional flight fails the gate. Traffic recovery
outside flight and difficulty pace ordering remain visible in the report;
do not change difficulty or tuning parameters until measured evidence
supports the change. The original four-car optimizer continues to run.

This is headless verification, not Android visual validation. Fixed height,
directionality, and ordinary-road physics are unchanged. Review the matrix
artifact and real-device flight/readability before calling the feature fully
validated.

## Phase 3 — jump presentation

Intentional takeoff is a one-shot engine event, emitted after recovery
resolution, and an optional presentation flag follows that flight until
ground contact or reset. An intentional landing is marked on the existing
landing event; ordinary bridge drops retain their former effects.

- Six short takeoff puffs originate on the ramp, in its raised effect layer.
- Twelve contact particles spread from the four tire contact positions on
  landing. Existing asphalt, dirt, grass and ice materials determine color.
- Airborne cars gain up to 26% extra body scale based on actual clearance;
  daytime projected shadows remain and night flight gains a small soft
  ground shadow. No pose or camera physics change.
- The local car gets a brief filtered-noise suspension-release cue; the
  existing suspension/impact sound and haptics play on landing. Tire contact
  and slip audio are muted during intentional flight, engine audio continues.
  Audio preferences and unlock gating remain authoritative.
- Existing 180-particle simulation/native budgets and low-quality reductions
  remain intact. Additional particle births do not consume simulation RNG.

No saved or network fields, geometry, AI policy, speed, gravity, or contact
load change. The extra flight marker is runtime-only. Revert the presentation
slice independently to restore the original feedback. Domain/component
tests cover one-shot events, landing burst, render scaling, night shadow,
and local audio routing. CI, optimizer and physical Android review are
required before release; the final visual mix is provisional.

## Phase 4 — swept contact and airborne momentum

The ramp lip uses the same finite physical support radius as the road contact
query, including the drivable shoulder. Nearby curved receiving segments
cannot remove supported ramp contact before the lip plane is crossed.
A forward grounded sweep samples the raised surface and local longitudinal
grade at the crossing position, not at the centerline. Takeoff velocity
uses the velocity projected onto the incoming lip tangent. A supported lip
crossing can launch even if the car leaves the road by the end of that tick.
Leaving raised ramp support without a valid upward takeoff now starts a
gravity-driven fall rather than snapping to ordinary road underneath.
The ordinary lateral bridge-fall recovery policy remains unchanged.

Zero tire load uses world-space velocity with chassis aerodynamic drag;
surface friction, AI/boost speed caps and driver braking or steering do not
remove airborne momentum. Ground contact restores the existing handling
model. This does not change charged Boost Practice activation rules.

Regression coverage: `tests/domain/jumpRamps.test.ts` (finite edge, curved
receiving arm, diagonal and local height/grade), `vehicleVerticalDynamics.test.ts`
(unsupported fall, cross-slope), `airborneMomentum.test.ts` (all four chassis,
all surfaces and controls) and `hillsideJumpRegression.test.ts` (a small
Danger Crossover-derived hillside section, 12 controlled player launch and
landing cases). Run these fast Vitest tests without Playwright, then the
existing headless AI flight matrix and matched physics gates. The AI matrix
is not a substitute for the controlled player regression.

The deterministic simulator changes for airborne cars. No save, track,
input-tape or network schema changes are needed. The server's existing
bundled verifier digest identifies new physics; existing retained Cup
verifiers must remain available for pinned attempts. Coordinate a compatible
client release with active verified Cups rather than reinterpreting old
proofs against the new physics. Recorded ghost positions remain readable.
