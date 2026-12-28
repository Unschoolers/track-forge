# AI tuning ownership

**Architecture invariant:** no track-specific AI rules. A track's geometry, local surfaces, crossing structure and its validated race options are inputs; its name, saved ID, content hash and manually indexed segment list must not select a dedicated racing line, handling rule, speed bonus or difficulty. Use real tracks only as deterministic regression fixtures. See [architecture](architecture.md#shared-invariants-to-protect).


All courses use the same dynamic racing-line planner with per-car driving profiles.

Trailing-rival catch-up is disabled when the estimated progress gap is one
second or less, including tied and leading rivals. From one to five seconds,
the engine speed target and acceleration parameters increase linearly from
1× to 1.5× (12.5 percentage points per additional second), capped at 1.5× across
all difficulties. The same curve decreases as the gap closes, with no retained
bonus. Recalculate every physics tick; a rival ahead by validated lap or gate
progress is never eligible. On flat road, enforce the current permitted AI
longitudinal speed, including after assistance expires; gravity and airborne
motion retain their existing safety limits. Never infer a lap-sized gap from
an ambiguous same-sector circuit wrap. Catch-up power is for straight road
segments only. The braking planner extends its preview with speed squared and
keeps the stock corner apex and tire/brake force model. The bonus must not
raise corner targets, grip, steering authority or service-brake force.
Difficulty changes the driving policy rather than engine power. Garage
builds belong only to the player; same-color AI
rivals remain stock. Validate straight-line parity and the upgraded Green
versus leading stock Green regression in `tests/domain/aiStraightPace.test.ts`.

| Concern | Authority |
| --- | --- |
| Driver difficulty behavior and UI descriptions | `src/domain/config.ts` — `DIFFICULTY_SPECS` |
| Per-difficulty overtaking behavior | `src/domain/config.ts` — `AI_OVERTAKE` |
| Which driver technique, rival pace, Arcade corner reserve to use | `src/domain/race/ai/difficultyPolicy.ts` |
| Physical car response and surfaces | `src/domain/race/vehiclePhysicsConfig.ts` |

Arcade uses the shared steering controller for every course. Per-car profiles calibrate Hard; difficulty-specific corner reserves, mistakes and overtaking control lower difficulties.

When changing AI balance, first update the owning data or policy, then run
`tests/domain/aiDifficultyPolicy.test.ts`, the relevant car-handling tests,
the seeded Émile race, and `qa:lanes`. Keep physical braking/grip and the
AI planner's predicted stopping ability consistent; do not tune all levels
globally to compensate for a single hairpin regression.

### Hard rival calibration

`hardRivalProfiles()` in `aiCarDrivingProfiles.ts` supplies race-local Hard settings to both RaceSession and the lane simulator. The verifier bundles the engine defaults in this module, so keep new calibration inside the factory and compare the built verifier bytes. Normal, Easy and player physics retain their original settings. The optimizer also loads the profiles of the revision under test when the current QA harness runs against an older checkout.

Green and Blue ease off in sharp turns based on local curvature. Red and Blue use separate ice entry targets from their engine defaults. Yellow targets more speed on paved bends while it holds a clean line. The existing slip and road-edge checks taper that allowance. Dirt and ice keep their previous targets.

Blue’s stronger asphalt brakes use the same surface traction calculation in
the vehicle step and the entry planner. Hard carries more speed into paved
bends when settled. Normal aims closer in technical corners and raises its
target speed while stable. Normal and Easy reserve less speed for bends.
These lower-difficulty decisions apply across courses and surfaces. They
leave physical grip, loose-surface braking and the recovery rules unchanged.
Check the matched physics comparison, Émile, Kids Room and reverse bridge
traffic together when adjusting this balance.

Run the [recorded-input diagnostic](race-diagnostics.md#reproduce-a-race-against-the-recorded-player) before comparing seeded solo and traffic runs.

### Hard Green edge pursuit — December 28, 2026

A Canyon Fun race export showed substantial corner-braking and off-road time,
including an uncontested slow Red lap. Full AI-to-AI passing was not the
primary cause. Hard and Normal retain their existing compact rival clearance.
The live Hard Green profile now uses `hardEdgeAvoidanceScale: 0.17` instead of
0.1: the existing pursuit planner shortens its target slightly more near the
projected road edge, leaving centered steering and physics unchanged.

Matched fixed-step simulator runs (seeds 1 and 4331; four cars, solo and
four-car traffic on Canyon, Pine, Meadow, Kids Room, Figure-eight, Desert
Reverse, Émile and both jump study courses) covered 144 races / 360 driver
finishes. Canyon Green solo improved 80.796 → 74.240 s; the matching
Green-led AI grid's Green rival improved 74.834 → 72.455 s. Across the whole
matrix all races finished, recoveries fell from 12 to 8, and off-road time
fell from 240.63 to 191.73 s. No matched driver added a recovery or regressed
by more than the greater of 1 second and 2%. Canyon Normal Green solo (75.627 s) is 1.87% longer than matched Hard. Small pace
tradeoffs remain on other courses; no track identity selects this profile.

The recorded human input did not finish in the current replay simulator; the
measurements are current-engine, same-geometry stock AI comparisons, not an
exact reenactment of the upgraded player's race. A separate fixed-input
surrogate used the exported garage build and identical 4,175 simulated player
control ticks: the player finished in 69.575 s in both runs; Green improved
76.577 → 73.268 s, with no recoveries before the player finish (two seeds).
More aggressive Green, Red and Blue candidates were rejected for new recoveries or pace regressions.
Keep this calibration in `hardRivalProfiles()` and compare the verifier bundle
bytes before release. `tests/domain/aiDriver.test.ts` directly checks centered
and near-edge pursuit, alongside the existing seeded race safety tests.

### Recovery-first technical-corner tuning (#315)

`technicalCornerPaceScale` and `technicalCornerPursuitScale` are optional per-car driver-policy reserves for all difficulties. They smoothly fade in on local curvature, default to 1 (unchanged), and do not modify the chassis or gates. Use `node qa/optimization/reliability.mjs` to screen the expanded 48-case Hairpin matrix against its frozen starting profiles, then validate the combined candidate across all six study courses. The report preserves each failure, and candidate selection cannot introduce new recovery, timeout, or unrelated engine error debt in any compared case. No track-specific production rules are allowed. Do not copy a proposed profile into production until combined validation is clean.

The search now validates every promising coordinate against all six study tracks and both seeds **before** accepting it, including the pace of every rival. A profile may also tune the curvature activation point so ordinary curves do not inherit a hairpin reserve. At most two coordinate passes are made per run. The baseline comparison remains frozen and no new recovery, lost finish or unreviewed >1s slowdown can enter the selected profile. `--verify-only` tests the actual checked-in profiles against the strict 48-case matrix.

The next lab iteration revalidates the previous five-recovery candidate against the original frozen baseline before resuming. Yellow's apex-cut scale, sharp-entry reserve and preview combinations are searched first; Green's lower-difficulty reserve is searched for the remaining Normal traffic recovery. These are experimental overrides only, with unchanged production profiles and acceptance gates.

The three-recovery seed is now resumed and revalidated. The next bounded Yellow search couples Hard corner target, pursuit preview and edge avoidance, plus steering gain/reaction combinations. The two forward missed gates and one traffic off-road recovery remain the target; all original matrix and cross-track gates still apply.

The combined candidate at 7b349682 passed all 48 Hairpin cases with zero recoveries, DNFs or errors and all 96 matched cross-track trials with no regressions (run 45395237707). Promote exactly those four profiles and run the strict checked-in-profile matrix; required CI remains mandatory. Two pre-existing cross-track recoveries remain.

Promotion at 8330c51 failed existing required Bridge crossing, Émile difficulty-order and Kids Room pace gates. Green's 1.2 global lower-difficulty reserve also exceeds the existing policy contract. Restore the last passing production profiles. The repair lab retains only the measured Hard overrides, scopes local technical-corner reserves by difficulty, then searches lower levels independently against the Hairpin matrix, frozen Kids Room timing and matched Bridge checks. Required CI still decides production eligibility; no thresholds were changed.

Run 45404929348 validated the difficulty-scoped repair on fc05cf4: all 48 Hairpin trials finish with zero forced recoveries or errors; 116 matched additional trials reported no regressions. Aggregate Hairpin time was 2147.083s (baseline 2264.033s), off-road 99.35s (baseline 203.783s). Promote exactly the measured profile overrides and verify the actual production defaults with the strict Hairpin matrix and required release checks. The lab is not a substitute for production CI, especially the seeded Émile difficulty balance and frozen Kids Room checks.

Owner-approved temporary pace-only debt (#315, follow-up #314): production validation at e17061e passed 1379 tests, with only the Émile Medium/Easy separation failing (Hard 60.78s, Medium 64.85s, Easy 65.72s; exact gap 1.3536089%). The previous approved 2.91% floor is temporarily replaced by the measured 1.35% floor (rounded down), preserving the desired 3% target, strict difficulty ordering, finish/recovery requirements, Hard-to-Medium gap, field-spread and maximum slowdown bounds. The matched optimization gate passed and the fast lab reported no combined recalibration failures before the same Émile assertion. Restore the 3% target through per-car tuning in #314, not physics or track-specific exceptions. Evidence: runs 45406132612, 45406132645, 45406125561.

**Superseding owner decision (#315):** a minimum 1% adjacent difficulty gap is the permanent balance contract, replacing the prior 3% target and temporary 1.35% Émile floor. Both Normal/Hard and Easy/Normal finish-time ratios must be at least 1.01. The same threshold is enforced on Émile's existing field-average comparison and each matched car/seed in the Kids Room solo benchmark. No pace debt is needed for the measured Émile separation. All existing finish, recovery, maximum slowdown and cross-track requirements remain independent and unchanged. See `docs/ai-difficulty-tuning.md`.

### Off-road rolling resistance

The off-road base rolling resistance is 12 simulation speed units/s²
(previously 7.5), multiplied by the existing per-car terrain drag and tire
contact load. On-road resistance remains 1.15, including authored dirt and
ice roads. This increases the cost of leaving the road without an immediate
velocity clamp or a track-specific rule. Check matched AI optimization
baselines, lane recoveries and corner-cutting behavior before promotion.
Rollback is the single base constant in `vehiclePhysicsConfig.ts`.

### Garage integration calibration (PR #840)

With base resistance 12, run 48409528257 screened 2,688 stock AI trials.
The combined candidate had zero ineligible matched comparisons (168),
including the two Desert Reverse Blue recovery regressions. The fleet
mean gain was only 0.0345 s, so the lap-benefit-only optimizer rejected it.
Apply the measured joint candidate for verification: Blue hardSteerGain
2.58, Red hardLookAheadSamples 12, Green hardEdgeAvoidanceScale 0.1,
Yellow hardSteerGain 2.7. This is not a production promotion.

The approved gameplay objective is more off-road slowdown, not faster AI.
Before using the existing gameplay-improvement classification, compare
actual player probes on the reference and candidate: all four grass terminal
speed observations must decrease and asphalt probes must remain identical.
Do not relax recovery, finish, timing-review or matched-physics gates.
This probe measures controlled grass behavior, not a track-specific shortcut.
The separate player garage study completed with five rejected holdouts and
one manual-review build; do not infer balanced point weights from that run.
