# Player car tuning contract (in development)

The garage owns a separate allocation per car ID. AI cars always use the
existing stock chassis and terrain values plus AI driving policies. A Hard
rival of the same color as the player must not inherit player upgrades.
Different player performance can legitimately influence traffic and catch-up;
it must not change a rival's physical configuration.

The proposed allocation contract is five integer attributes (speed,
acceleration, handling, braking, offroad), 1–10 each, totaling 30.
A point transfer is atomic; malformed or overspent allocations are rejected.
The budget is provisional until calibrated. Default allocations, mapping
curves, persistence and UI are deliberately not enabled by this slice.

The domain race factory accepts already resolved player-only physics and
copies/freezes the chassis and all surface modifiers. The race stepper passes
the snapshot only to the player, even for direct-control non-player slots.
Offline player trials use the same factory. The optional override is absent
from existing stock races and the AI integrator rejects accidental use.

Before wiring allocations to physics, use the AI optimization lab to derive
monotonic, bounded conversion curves and test combined allocations on separate
calibration and held-out tracks. Preserve per-car identity and report
non-finishes and recovery changes. Do not assume each parameter percentage has
equal performance value. Ghost/record categories and multiplayer compatibility
must be explicitly reviewed before enabling customization in scored races.

Tests: allocation conservation/validation, immutable race snapshot,
same-color Hard rival independence, direct-control non-player independence,
and rejection of a player override at the AI physics boundary.

## Garage preview

Home and Race Setup open the Liquid Glass garage. Four draft identity
allocations are editable with +/- controls, reset per car, and saved atomically
through the existing preference snapshot. Changing selected garage car does not
change race selection. Unallocated points are UI-only. Saved builds are not
used by the race factory until calibration and records/multiplayer policies are
ready. The shared optical adapter provides group lenses; Low graphics uses the
existing paint-only fallback. Failed commits retain the draft for retry.

## Playable revision garage-v1

Modified allocations now apply to normal quick AI races, with bounded per-point
multipliers around the factory identity allocation. Factory allocations are
exactly stock. The first envelope prioritizes speed conservatively (0.5% per
point), then acceleration and service brake (1.25%), handling (0.75%) and
loose-surface response (0.875%). This is a playable provisional mapping, not
an equal-lap-time proof: the latest pilot study accepted 43/44 build validations
and 346/360 matched comparisons. The actual conversion is versioned and frozen
at race start; a retry and last race retain the same allocation. Modified runs
are unranked, do not award quests/medals or overwrite stock ghosts. Ghost, cup
and nearby races retain stock physics. The optimization lab tests three combined
allocations with the same candidate budget and independent holdouts. Review
results before ranked use. The prior preview-only notes describe earlier slices.

Garage UX: car tabs show unallocated points and edited drafts, the point budget explains transfers, and the compact portrait hero keeps car details and point controls in view. These UI changes do not alter the provisional physics mapping.

The performance meter compares each allocation with the selected car's factory
points, including previously saved builds: unchanged points use the car accent,
added points a brighter shade, removed factory points a darker shade, and
unused slots remain neutral. Reset restores the factory meter. Car tabs and the
budget retain incomplete-build feedback; the bottom explanatory copy is omitted.

## Unified garage

Each car has a Race build and a Drift build. Race uses five attributes and 25 points. Drift uses four attributes and 20 points. Garage validates both edited maps before a single preference write. A Drift-only change preserves the existing Race map, including an absent key. A failed write leaves the drafts editable. Stock, featured-car and rematch restrictions still apply. See [Drift](drift-prototype.md) for the offline calibration tool.

Performance and Paint use one car selector and shared preview. Paint unlock/equip is an immediate atomic wallet transaction (80/50/30/15 matching cans according to rarity; owned colors equip for free). Performance edits stay in a separate draft across wallet refreshes and tab switches. Home no longer has a separate Paint Shop. Both Home and Race Setup use the unified garage.

### Current tuning rules by mode

| Entry or run | Build used |
| --- | --- |
| Normal, Ghost, Time Trial and career races | The selected car’s saved Race build. A friend challenge fixes the car. |
| Solo Drift and Drift test drives | The selected car’s Drift calibration, independent of its Race points. |
| Nearby Race and Drift | Each local driver’s saved build for the final lobby car and discipline. Nearby Cups stay stock. |
| Arcade and editor previews | Published games use the selected Arcade car’s Race build. Previews use the test car’s build for the discipline. |
| Boost Practice, Classic, Curated and Custom Cups | Stock, even when that car has a modified build. |
| Weekly Cup | Legacy solo uses the featured car’s build. Verified tuned attempts freeze the issued build. Verified stock, mixed and lineup events stay stock. |
| Cup Training | Tuned events use the active attempt’s build or the current saved build before a run. Other events use stock. |
| Private Cup practice and certification | Practice uses the featured car’s saved Race build. Certification uses the server’s stock ticket. |
| Shop, skin and sector trials | Shop previews can use the unsaved draft. Skin trials use the skin car’s build. Sector practice retains the source setup. |

Results accepts tuning saves only for the car that finished. A valid save merges that car’s allocation with the latest saved builds, so stale values for other cars cannot overwrite them. Pause keeps the full car selector. Retrying from Pause applies the build of the original race car.

## Garage-v2 tuning envelope

Ten points target +15% and one point -15% relative to each car's factory value, anchored at factory. Combined chassis and terrain modifiers can stack; Red's dirt/grass ceiling and Yellow's floor preserve a strict advantage for the truck in effective speed, acceleration and grip across legal allocations. Ice retains separate identity. This protects physical parameters, not guaranteed lap outcomes. Garage-v1 snapshots use their old mapping; saved allocations need no migration. The optimization lab exercises all five 10-point allocations and a combined speed/off-road extreme using the v2 resolver. Inspect lap and recovery evidence before merging; a 15% parameter target does not imply 15% faster laps.

## Ranked solo races with tuning

Normal, ghost and time-trial races use the selected build and share existing ranked categories by car, course, laps, difficulty and mode. Each score and local best ghost carries the frozen non-stock allocation and revision; ghost keys deliberately ignore builds. Stock and legacy entries without metadata remain readable. Results show the player, AI factory allocations and tuned ghost build if available. Quests and medals apply as for stock solo races. Ordinary Nearby and LAN rounds read the local driver's saved setup for the final lineup car at staging. Drift uses its separate four-stat build. AI, classic/custom Cups, Nearby Cups and boost practice stay stock. Solo Weekly World Cup rounds allow the featured car's saved garage build. Shared creator challenge pose exports remain compatible and do not carry tuning metadata.

## Garage navigation

Tune, Appearance and Racers are the three primary sections. Paint inventory and transaction history are secondary views of Appearance, not competing top-level tabs. History is also reachable directly from Appearance and returns to the originating view. Returning from the inventory restores the Appearance controls; unfinished performance allocations remain intact across all sections. Post-race Save & race again retains its existing tuning behavior.

### Tune-first layout

The car selector is sufficient vehicle identification in Tune. Large painted/stock vehicle artwork is created only on Appearance and removed on leaving it; Racers retains its own card artwork. Tune shows the selected chassis role, the actual count of unassigned points, compact meter/control rows and a visible explanation when incomplete allocations prevent saving. Ready cars omit redundant status text; incomplete and edited drafts retain visible badges and accessible state. Reset build still resets only the selected chassis. The persistent header contains three compact tabs and Close. Portrait uses one full-width tuning panel; wide landscape places the selector beside the panel, with a single scrollable body and persistent save/reset footer. Existing allocation, appearance, racer, and rematch behavior remains authoritative. Device verification is required on narrow portrait and short landscape.

## Garage-v3 neutral tuning

Every chassis starts at five points per attribute (25 assigned, zero available).
The cap is 25 (five attributes × five points); increasing one attribute requires
freeing points from another. Allocations with unused points can be saved and raced.
The existing 1–10 bounds, ±15% parameter envelope and terrain identity
protections are unchanged. The neutral anchor is identical across chassis;
stock car and AI physics are unchanged. Existing v1/v2 race snapshots retain
their historical anchors and exact 30-point validation.

Garage preferences store a versioned build payload. Untouched legacy factory
allocations become the neutral defaults. Customized legacy allocations retain
their points where possible: excess above 25 is removed one point at a time
from the highest attribute (ties follow attribute order). Values at or below
five are not reduced by migration. This can change their effective physics in
future races; Reset build restores stock. Historical races and ghosts are not
rewritten. The unreleased v3 keeps its revision and preference format.

The five existing labels display live comparative parameter indices next to
their names (factory Blue = 100). Speed, acceleration, handling and braking
represent the tuned chassis maximum, acceleration, grip and braking traction
parameters respectively. Off-road averages the effective speed, acceleration
and grip parameters on dirt and grass relative to stock Blue. They are not
real-world units or measured lap performance.

## Garage-v4: brake stability (phase one)

New race snapshots add a fixed 0.12 brake-stability scale increment per
braking point relative to neutral five. Brake pressure blends this scale
into rear tire capacity and yaw recovery; a weak build retains more yaw
and slip under braking. No random shake is injected. Straight undisturbed
braking, coasting, stock vehicles and AI retain the existing behavior.
Handling still owns underlying grip. Longitudinal braking and all other
attribute mappings are unchanged in this phase. The v1–v3 snapshots retain
their former behavior and budget; existing preferences need no migration.

The increment is provisional. Complete the fixed-point mapping in the next
phase before final AI & Physics Lab calibration, including matched allocations,
holdouts, recoveries and touch driving feel. This slice can integrate without
promoting a production build. The braking display still reports longitudinal
traction only; update comparative indices with the final mapping.

New clients read v3 and v4 scores, ghosts and last-race snapshots. The active
revision is separate from supported revisions and their physics mappings. A
rollback must change only the emitted revision to v3, retaining v4 decoding
and physics. Do not revert to a binary that predates the v4 decoder: older
clients reject v4 metadata, and rewriting a record bank can discard those
records. Before production promotion, verify mixed-version cloud sync and
coordinate compatible client upgrades; no metadata may be relabeled as v3.

## Garage-v5: fixed increments

Five remains the exact factory anchor; the point limits and 25-point budget
are unchanged. Asphalt speed changes by 9 simulation units/s per point.
Speed points do not change the maximum speed or numerical ceiling on loose
surfaces. Off-road changes effective maximum speed on dirt, grass and ice
by 5 units/s per point, never on asphalt. No garage bonus multiplies another.

Street engine acceleration, grip and base braking traction change by 6.5,
0.05 and 0.08 per point; brake stability retains the v4 increment of 0.12.
Acceleration and handling also affect loose surfaces with smaller fixed
increments to preserve existing terrain specialties. Off-road additionally
changes loose-surface acceleration and grip.

| Surface | General acceleration / grip | Off-road acceleration / grip |
| --- | --- | --- |
| Dirt | 3 / 0.035 | 3 / 0.03 |
| Grass | 2 / 0.035 | 3 / 0.03 |
| Ice | 4 / 0.02 | 4 / 0.02 |

These are absolute configured parameter increments, not measured lap-time
improvements. The terrain multiplier is derived from the effective target.
Legacy v1–v4 race snapshots keep their conversion; saved preferences keep
their points. Garage labels show configured values in simulation units and
coefficients instead of a Blue-car index. Off-road displays the mean
configured maximum speed over dirt, grass and ice. Existing Liquid Glass
layout remains unchanged. Values are shipped as provisional and can be characterized with the standalone
Garage Physics Lab (`npm run qa:garage`); human playtesting determines fun and
competitive balance. No automated point-weight changes are made.

While editing, a signed delta beside each changed stat compares the draft with
the saved setup for that car. Numeric details show the saved and draft point
allocations and configured parameter values, with a description of the effect.
A failed Save keeps the draft and its deltas. A successful Save advances the
baseline for subsequent edits.

### Blue braking on asphalt

Blue uses the same pavement brake multiplier for players and AI. It sits
between Red and Yellow at equal entry speed and equal garage settings.
Increasing raw brake force alone would leave stock Blue at the tire grip
limit. The pavement multiplier acts after that limit. A smaller steering
response below 15 units/s keeps the trajectory under the 45° cap at full
brake and steering lock. Dirt, grass, ice and the garage point mapping stay
unchanged.

Run `npm run qa:garage` for 60 Hz measurements. From 170 units/s on flat
asphalt, the stock player stops in 97.6 simulation units for Red, 114.2 for
Blue (previously 151.9), 124.7 for Yellow and 134.7 for Green. The handling
tests also compare all four cars with the same low-braking build.

The verifier build produces a new physics digest. Retain the old artifact
for pinned Cup sessions. Replay fields and saved builds stay unchanged.

## Pause → garage → retry

Ordinary solo races, including private friend challenges and public creator ghosts, expose Return to Garage from the pause menu. The existing Garage opens on the current race car; closing it returns to pause without changing the running session's frozen tuning. Retry starts a new attempt with the same course, car, laps, difficulty, weather, lighting and grid, applying the saved build. Save & retry saves edited builds first and only restarts after successful persistence. No abandoned result, record or reward is created by the interrupted run. Private friend challenges retain their exact signed ghost, course, direction, locked car, laps, mode, difficulty, lighting, weather and inbox reply binding; only the local car build is replaced. Ranked, Cup, Nearby, weekly ghost, Boost Practice and owner Cup practice runs do not expose this entry. Existing post-results garage behavior remains unchanged. The shared Garage and pause material are reused; no live-canvas refraction is added.

### Post-race actions

Ordinary solo results offer Swap Car & Retry (primary after a win; Retry primary after a defeat). The existing car picker marks course wins and restarts the exact event with the selected car's saved build. Locked ghost challenges, cups, ranked submissions, nearby and practice modes do not offer car swapping. Tune Car opens the existing garage in current-car, performance-only mode; Home and Race Setup still offer the full garage. No track editing action is exposed in race results.

### Weekly Cup preparation

The Weekly Cup entry action opens the existing Tune screen with only the event's featured car. Starting with the saved build requires one tap; edited builds are saved atomically before starting, and failed saves prevent entry. Back returns to the Weekly Cup details without replacing a checkpoint. The confirmed start validates the week/account and reuses the existing leader download and race launch. Classic and Custom Cups retain stock-car behavior.


### Verified Weekly Cup tuning
The immutable `verified-tuned-v1` scoring contract uses the existing garage-v5
point allocation (five integer attributes, 1–10 each, maximum 25 points). The
featured car is fixed. Tune is the default preparation Garage tab and Appearance
remains available. The player may select a different saved build for a new run,
but a server-issued attempt records the allocation (including factory points)
once. Subsequent round starts, retries and resumed runs use that exact allocation
regardless of later preference edits. Training uses the same saved build or, if
a run is unfinished, the frozen attempt build. Training does not issue official
attempts, reserve sessions or change standings. The server verifies each race
using the issued build, and the best leaderboard result retains that exact build;
a later garage edit cannot change a published result.

Existing `verified-v1` events (including the already-selected Red Fury), their
standings, proof hashes and historical verifier builds stay stock. Existing
published manifests remain immutable. New drafts and automatic future selections
use tuned scoring after compatible native and web clients have been released
through the protected promotion flow. Until then automatic scheduling preserves
the stock contract rather than locking out existing clients. Owner-only draft
certification remains stock and noncompetitive. No stored preference migration,
player economy change or new reward path.

Tuned Cup Training compares a completed run's elapsed time with the most recent
completed run on a different build under the same round settings. Results show
the measured time difference, and Race analysis lists the changed allocations.
The comparison stays available on same-build retries. The app keeps two distinct
setups per round in memory, scoped to the active Cup revision and profile.
Account changes, a different Cup or revision, and rehearsal clear the history.
