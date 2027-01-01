# Mobile gameplay QA

The `test/gameplay-qa` change adds a **real-browser touch regression harness** to
Track Forge. Chromium uses a mobile viewport and CDP touch contacts, so the test
sends overlapping fingers to the actual Phaser canvas and the DOM brake button.

## Run locally

```sh
npm ci
npx playwright install chromium
npm run qa:mobile
npm run qa:mobile:production
```

## Start on Home without a promotion

`npm run qa:owner` boots the local game, signs in a disposable test owner through the email screens, and captures Home without a promotional dialog. It seeds today's seen state for the active campaign before startup using the same preference as the game. The season banner remains. The browser blocks external traffic and uses a local API fixture. Closing the browser discards its storage.

```sh
npm run qa:owner
npm run qa:owner -- --promotions normal --out qa/results/promotion
npm run qa:owner -- --drift --out qa/results/drift
```

**normal** leaves the promotion preference untouched. An eligible campaign should appear on the Home screenshot. With **--drift**, the check then closes that specific dialog if present. The default path asserts that no promotion appeared and taps Solo normally. Other dialogs remain visible and can fail the check. **--drift** signs in a registered player without owner privileges. It draws and expands a circuit, changes environment, adds paint, zones and a prop, then tests Play, private saving, reopening, the garage, a timeout, retry and a sprint best. Only the title uses a direct click. Set `CHROMIUM_PATH` to select an installed Chromium. Screenshots default to `qa/results/owner`.

For other journeys import `withOwnerHome` from `qa/visual/ownerSession.mjs` and pass an async Playwright page callback and `{ out }` with an existing output directory. Use `{ out, promotions: 'normal' }` for normal campaign behavior. The helper owns the visual resource lease, Vite and the browser. It never uses real credentials or changes a player's preferences.

## Mobile CI

The `Frontend` GitHub workflow's mobile gameplay and production smoke jobs runs these scenarios on
gameplay-code and dependency PRs and uploads reports and failure screenshots
for seven days. The development suite runs in two independent CI shards,
and the production smoke runs separately. After Playwright discovery, tests
are assigned longest-first to the least-loaded shard using the checked-in
`qa/browser/shard-timings.json` duration snapshot (milliseconds). New or renamed
tests use a 12-second estimate and are included automatically; estimates never
change test assertions, timeouts or retries. Each shard retains its own report.
Refresh the snapshot from successful CI test-duration logs when the mix changes.
The planner prints estimated load for each shard. The initial snapshot is from
[Frontend run 47127157753](https://github.com/Unschoolers/track-forge/actions/runs/47127157753):
the slowest shard ran 4.5 minutes; replaying measured durations predicts about
2.9 minutes with the same four runners. This is an estimate, not an after-run benchmark.
Touch input and actual GPU rendering remain live; deterministic ramp travel advances normal 60 Hz physics ticks between three real rendered checkpoints, checking grounding at every advanced tick. Frame-pacing sampling is opt-in. `npm ci` installs the pinned
Playwright runner. The production smoke starts a race through the same UI players use. In GitHub Actions it downloads the exact verified production web artifact by ID, shared with native packaging; it fails if the artifact is missing instead of recompiling. Local smoke still builds before starting Vite preview.
Set `TRACKFORGE_CHROMIUM_EXECUTABLE` to a locally installed Chromium executable
to use it for either suite.

## Functional and visual pixel density

All development and production Playwright scenarios use the shared Pixel 7 profile with `deviceScaleFactor: 1`. Mobile viewport dimensions, touch support, user agent, actual browser rendering and application graphics settings are unchanged. The existing storm fixture retains High effects and pixel assertions. This also applies to opt-in browser performance captures; label their pixel density and do not compare them directly with historical high-DPI captures. High-DPI-specific rendering regressions require separate physical device verification. Never lower production graphics quality or pixel thresholds to improve CI timing. Refresh the duration snapshot from a successful run only after checking all discovered development scenarios pass.

## Required browser suite

CI distributes every required scenario across two duration-balanced shards.
Consolidate related journeys into named Playwright steps so that they share application
startup, while keeping browser-only assertions on touch input, rendering, persistence,
navigation, audio, downloads, and responsive layout.

- Home/Options, library filters/cards/scroll, race setup, and nearby lobby checks share their respective UI journeys. Favorite add/remove and search behavior are covered by DomUiHost component tests; exercise the one-card/search layout once and the empty/full layout at each viewport instead of replaying identical mutations at every width.
- Audio Options slider commits, reopening Options, stable player identity and independent volume persistence are tested at the component/repository boundaries. The browser audio scenario retains real onboarding, Web Audio unlock, mute/unmute, soundtrack transitions, pause and foreground/background behavior without a second application boot. Other browser journeys still exercise reload and persisted onboarding. No browser-only audio assertions are replaced with a fake sound backend.
- Paint consecutive street, dirt and ice sections across a straight and a bend. Inspect the joins in the editor, flyover and day/night races. Look for a textured transition, readable surface markers and no fine bars across the pavement. Check a closed loop seam, a split arm, an approach to a bridge and two short neighboring segments. Grip and AI must follow the authored surfaces.
- Run `npm run qa:mobile -- qa/browser/editor-controls.spec.mjs` for brush selection, changing and flipping a placed prop, dragging, saving, reopening and starting a night race. Inspect the attached brush and inspector screenshots in the Playwright report. Check that cacti, rock spires, shadows and books turn with the ground through a bend. Desert ridge plants stay rooted while tumbleweed rolls. In Cityscape, pin the highlighted Random variation, point its door at a street, Copy twice and undo once. Save and reopen, then check the same house in a turning race camera. Verify that Random trees vary a little in size and angle, a fixed tree stays at 100%, and copies retain season and size. Rally fit, pinch and camera restoration share a separate journey.
- Onboarding and audio lifecycle, arcade driving/minimap/multitouch, Cup navigation/start, open-route checkpoint/results, storm rendering, and IndexedDB migration/recovery retain browser coverage.
- Custom HUD retains real mobile drag, save, resume and minimap geometry; persisted repositioning on a fresh HUD is tested using the real preferences repository in `touchLayoutEditor.test.ts`. The custom-HUD manual reload check remains below.
- Shop Studio retains an authenticated, read-only mobile layout/artwork smoke. Detailed price, schedule and draft assertions run as components; run `npm run qa:mobile -- --grep @shop-visual` outside CI for the full four-shot walkthrough.
- The storm smoke checks the saved race through the browser storage adapter. The Race Again test in `uiHost.test.ts` starts a fresh controller, restores the setup from storage and checks the car, weather, lighting, difficulty, laps, mode and grid without rendering another race.
- Nearby layout and Legendary paint load the real components and assets in lightweight browser pages. Chromium checks the glass filters, touch target sizes, lobby layout, image decoding and paint pixels. `nearbyLanJoinUi.test.ts` checks transport selection and diagnostics visibility.
- Scenery undo/redo, environment switching and palette selection are also covered by application/component tests. Signed export/import round trips and stable signing identity are covered by focused tests; real download/import remains in the creator-ghost browser scenario.

Performance captures remain opt-in, including the editor drag benchmark
(`TRACKFORGE_EDITOR_PERF_TRACK` or `TRACKFORGE_PERFORMANCE_QA=1` as applicable).
[Frontend run 47482714796](https://github.com/Unschoolers/track-forge/actions/runs/47482714796)
discovered exactly 20 tests; 19 passed, and the consolidated audio journey failed
because it tried to open an already-visible pause dialog after foregrounding.
Manual pause and native background/foreground now have distinct test steps:
foreground restores music but the race remains paused until the player resumes.
The timing map uses the 19 passing durations and a provisional audio estimate.
Historical four-shard estimates were 82s, 86s, 86s, 83s before startup and reporting overhead. With two shards the same snapshot is expected to produce approximately 168–170s of test load per shard. The reduction saves duplicated runner setup, not test work; elapsed PR time can increase. Refresh timings from a successful two-shard run.
Production smoke is separate from these 20 development scenarios.

## First pass: what is actually tested

- Open a seeded track and pinch to zoom without adding or saving road points.
- Pan with two fingers, regardless of the selected editor tool.
- In Road mode, start on the canvas and drag across View or Race. The stroke should pause over the control and resume on return. Releasing over the control should keep the last visible endpoint without activating the button. Undo and redo the whole stroke once. A second finger or a cancelled touch should still discard the unfinished stroke.
- Start a normal arcade race and steer with the left touch while braking with
  the right touch. Releasing all touches clears both controls.
- Confirm real race time and player motion advance; attach `gameplay-metrics.json`
  with driving state. Frame intervals are collected only by the opt-in benchmark.
- Observe uncaught browser errors and retain screenshots/traces on failures.

The QA bridge is available via `?qa` on the **Vite development server only**.
Browser tests can advance an unattended race through the normal fixed-step
simulation. The point-to-point results test uses this for its straight run. A bounded countdown helper advances only until GO in mobile touch, Cup intro and storm scenarios. The storm still advances in real rendered frames after GO; Cup layout is measured before advancing. The ramp scenario drives with the same input and fixed tick to each original position threshold, checks grounding every tick, pauses for the original GPU pixel assertions and resumes for the next segment. This checks sampled visibility, not continuous frame pacing; live touch and the opt-in performance benchmark retain real-time coverage. The production smoke checks the actual countdown and game bundle. No production physics, tick rate, scoring, AI tuning or renderer change is required.

## Simultaneous race controls

Hold the wheel or a steering arrow while using the pedals. Each finger releases its own control. With both arrows held, the latest press wins and lifting it restores the other direction. In Boost Practice, holding Boost requests one activation until released.

Tap Recover, the missed-checkpoint Reset Now action, or Pause with a second finger while driving. Each action must respond once on contact, even if the browser omits the click. After recovery or a solo pause, held inputs clear and require a fresh press. Check both hands, automatic and manual pedals, and portrait and short landscape.

## Custom touch HUD

Open Options → Controls → Control size → Custom from home and from a paused race.
Drag or pinch the wheel, both arrows independently in Buttons mode, Brake, Gas
in Manual pedals mode, and Recover. A tap selects a control for the size slider.
Keep a 48 CSS pixel minimum hit target. Check that a control dragged across
another one can reach either side without hiding the other control.

- Drag Recover onto the marked Minimap area. Resize it and nudge it toward
  the map. Check for at least 4 CSS pixels of clearance in both orientations.
- Set Recover to 160% and resize the other controls. Compare their centers and
  hit areas at countdown, Go, the first checkpoint and the first completed lap.
  A new timing row must not rescale the controls or shift a clear layout.
- Rotate with unsaved edits. Save both orientations, resume, then reload and
  choose Race Again → Start Race. Compare centers and hit areas in each race.
  Check simultaneous steering, throttle and braking, the Boost Practice button,
  and the pause button on a short phone.
- Verify Back cancels, Reset affects only the visible arrangement, and switching
  between Standard, Large and Custom retains previously saved layouts. Check
  both steering hands and both pedal modes. A new combination starts at Standard.
- Use `npm run qa:menus -- --screens options-controls,hud-wheel,hud-buttons`
  to inspect the actual editor. Include compact and compact-landscape in narrow
  screen checks. Physical-device reach and frame pacing still require hardware.

Custom layouts live in the local preference snapshot. Each orientation, steering
mode, pedal mode and steering hand has its own entry. Coordinates are fractions
of the available travel after subtracting control dimensions and safe insets.
The editor and race measure the same Standard controls and resolve collisions on
mount and viewport changes. The editor leaves room for the timing rows above
the map. When the map appears or the HUD resizes, the race checks its actual
bounds and moves conflicting controls without rewriting saved preferences.
There is no layout work on the race frame path.
Malformed layouts leave the other preferences intact. The existing presets
need no layout data or observer. The wheel lift and hint described below apply
to the presets. Custom keeps the same canvas steering response.

## Drag steering and visible wheel feedback

The drag layout shows the wheel on the selected steering side. On phones the wheel sits 24 CSS pixels inward from its original position, mirrored for right-hand steering. The wheel diameter still adapts to the space reserved for manual pedals. It stays above the drag hint and passes touches through to the canvas. The wheel and orange rim dot indicate the signed steering command up to ±100° of visual rotation. Drag anywhere on the exposed playfield or use the draggable desktop wheel.

Drag distance controls steering. Once past the initial 8% dead zone, the remaining fraction is raised to the power 1.6 for fine corrections near center. The first whole CSS pixel that reaches full lock is 118 at Low, 88 at Normal and 59 at High. The selected sensitivity is identical in both directions and at every touch origin. If a thumb starts too close to a screen edge to reach full lock, it must release and regrab farther inward; the input is not amplified. Dragging beyond full lock moves the origin so the first reversal takes effect without undoing excess travel.

Holding a finger preserves the selected angle, including while braking. Releasing the last steering input returns to neutral immediately, at every vehicle speed, with no residual steering on a fresh drag. Other held inputs retain ownership: another steering pointer takes over at its current angle, held steering keys or buttons resume control, and held pedals remain active. Cancellation, pause, focus loss and race reset clear affected input immediately as before. Steering buttons and keyboard remain immediate.

The wheel reads the same controller as the race input and reuses existing HUD updates; no extra animation loop or optical lens over the live race canvas. This is a paint-only gameplay control under the menu material contract. Physics, AI tuning and replay format are unchanged; replay samples record the applied input as before.

Component tests check location-independent sensitivity, holding, instant release, regrabbing, reset, pedals and wheel feedback on canvas/pad. The existing mobile browser journey also checks wheel visibility and that it follows steering while braking. On a physical phone compare edge reach, both steering hands, counter-steering and small corrections across all four cars before final calibration.

## What this does not prove yet

The browser harness does not benchmark an actual Android GPU, confirm the
subjective quality of steering/drifting, or autonomously drive full races.
Those are follow-up stages: deterministic bot-driven race comparisons, then
occasional device-farm smoke tests using the assembled APK. Frame timings from
a shared CI machine are diagnostic, not a stable pass/fail FPS target.

Touch events are Chromium browser simulations, not physical finger hardware.

## Race performance

See the [race performance baseline](race-performance.md) for repeatable frame,
simulation and race entry measurements on Android and Chromium.

## Deterministic Arcade sector checks

`npm test -- tests/domain/arcadeSectorComparison.test.ts tests/domain/arcadeAssists.test.ts tests/domain/rampDriving.test.ts` exercises fixed-step player steering and manual braking on street and ice hairpins and straight ramps. Verify the player can approach a bend in both directions with full throttle and only applies the service brake in response to input. Compare entry and exit speed, sector time, off-road incidents, and recoveries. Test Blue and Red on a signed APK with both steering layouts on a physical phone.

## Performance sampling is opt-in on CI

`qa/browser/race-performance.spec.mjs` is a diagnostic benchmark rather than a
stable pass/fail gameplay contract. Regular CI browser shards exclude it, while
retaining the gameplay/scene/touch regressions and production startup smoke.
The test remains available locally as `npm run qa:mobile -- race-performance`.
To run it in a CI environment, set `TRACKFORGE_PERFORMANCE_QA=1` before the
same command. Continue recording physical Android results through
[race-performance.md](race-performance.md); CI host FPS is not an Android target.

## Configurable race length

Casual circuit races support one through ten laps using the shared `raceLaps.ts` contract. Preferences, race-again shortcuts, local ghosts, signed creator challenges and Nearby race preparation preserve the selected lap count. Point-to-point races remain single runs, and official solo Cups and ranked races retain their prescribed lengths. The Nearby wire representation is unchanged; both peers need the updated client for lengths above the previous receiver limit of five. Older clients may also reject shared creator ghosts above three laps. Keep ghost frame and storage budgets unchanged; long ghost recordings use the existing compaction policy. Verify ten-lap selection, persistence, ghost discovery/sharing, Nearby Cup propagation and rejection of invalid lap counts.

### Button steering target size

Button steering uses twice the previous height (capped at 40% of the small viewport height for unusually short screens) and 12.5% more width for Standard and Large. Both buttons remain bottom-aligned and mirror with the existing steering-hand preference. Manual pedal fitting reserves the new button width. The paint-only live HUD material and all input bindings remain unchanged. Browser geometry checks cover the enlarged upper hit region and manual-pedal separation at 320px, 390px and short landscape. Physical Android ergonomic review remains required.

## Fast art and scene checks

If Chromium reports a crashed target on a memory-constrained Linux runner, compare the host’s `oom_kill` counter in `/proc/vmstat` before and after the capture. Check `MemAvailable` and `Shmem` in `/proc/meminfo`. A RAM-backed checkout and dependency caches compete with the renderer. Use disk-backed scratch space and run captures separately from typechecks and builds. Keep the viewport and graphics quality fixed when comparing results. The host counter includes other processes, and JavaScript heap size excludes graphics surfaces.

Use Node 26, the repo dependencies and Playwright Chromium. Set `TRACKFORGE_CHROMIUM_EXECUTABLE` or `CHROMIUM_PATH` to use another local Chromium. Results go into new ignored folders under `qa/results/` by default. These commands use local code and temporary browser profiles. No QA assets or telemetry ship in the game.

| What to check | Command |
| --- | --- |
| Day/night art, scale and animation without starting the game | `node qa/visual/atlas.mjs` |
| [Check an environment](environment-authoring.md) without Chromium or a track file | `node qa/visual/district-review.mjs --environment grass --recipe-only` |
| Review [paint, normal maps and lighting](environment-authoring.md#paint-and-lighting-in-one-review) with optional course usage | `node qa/visual/paint-review.mjs --track course.trackforge` |
| Check every prop variant and facing, ground, roads, brushes and zone samples | `node qa/visual/atlas.mjs --environment cityscape` |
| Generate the course, atlas, day/night editor and race gallery with timing samples | `node qa/visual/district-review.mjs --environment cityscape --measure` |
| Paint a private course copy from a JSON stroke recipe and review day/night | `node qa/visual/district-review.mjs --track course.trackforge --recipe recipe.json` |
| Editor and grid screenshots on the built-in Lakeside circuit | `node qa/scene-check/run.mjs` |
| One exported track in portrait at night | `node qa/scene-check/run.mjs --track course.trackforge --night --viewport 390x844` |
| A track still missing checkpoints | `node qa/scene-check/run.mjs --track course.trackforge --view editor` |
| Current working tree against local origin/main, including race measurements | `node qa/visual/compare.mjs --base origin/main --measure --out qa/results/review` |
| Capture only the new version after the next edit | `node qa/visual/compare.mjs --before qa/results/review/before --measure` |
| Rebuild an offline report from saved captures without launching a browser | `node qa/visual/compare.mjs --before qa/results/review/before --after qa/results/review/after` |

**Art.** Open `atlas.png` for 1× world scale, a car reference and enlarged cutouts. `atlas.json` records bounds, opaque area, frame hashes and timing. The catalog samples all five Meadow zones, three City texture dabs, the City districts and festival, and two placed props. The command rejects empty, edge-touching or identical day/night frames. Animated strips must repeat after four distinct poses. The crowd size contract uses opaque world area so a larger transparent texture cannot pass by itself. Add samples in `qa/visual/atlasCatalog.ts`. The normal map coverage tests still verify the source of lighting.

**Scenes.** Use `--track`, `--night`, `--viewport WIDTHxHEIGHT` and `--view race|editor|both` with either capture or comparison. Track imports go through the game’s parser and a temporary editable copy. External HTTP requests are blocked. Default captures use an 844×390 touch viewport, DPR 1, Medium quality, clear weather and a seeded four-car start. The tool warms the fitted editor’s visible tiles and records their counts before taking a screenshot. This measures final appearance. It does not measure interactive tile loading time. It verifies that the camera and starting grid stay fixed during capture. Use the route preview below for other weather, later track positions and driving.

**Compare.** Use a trusted local Git revision. The runner pins its commit, opens a disposable detached worktree and shares installed dependencies only for identical lockfiles. For different lockfiles, capture each checkout with its own installed dependencies via `--repo PATH` and compare the saved folders. Supply matching scene arguments when reusing just the baseline. A failed capture, mismatched export fingerprint, browser, scene settings, camera or starting grid blocks the comparison. Open `index.html` to drag across the scene, switch views or highlight pixel changes. The overlay ignores RGB differences up to 16 per channel and includes live animation. Review those differences visually.

**Timing.** `--measure` keeps the race running and stores the game’s CPU timings followed by a separate 60-frame WebGL draw and upload sample in `report.json`. The report includes elapsed race time and player coordinates at both ends of that live sample. Race positions can differ. Timing varies with host load and capture cadence. Repeat in both orders. The viewer shows paired metrics only for the same renderer and sample frame count. Software rendering cannot establish a device frame rate.

### Painted districts and material review

Store a local recipe in an ignored review folder and supply the exported course
as a separate input. Stroke coordinates are absolute world units, and each
point is a pair `[x, y]`. A single point dabs; successive points form one swept
stroke. Each stroke uses the production brush class and its normal capacity
limit. The recipe selects the course environment, so another environment's
material identifiers or district choices cannot leak into its appearance.

```json
{
  "environment": "cityscape",
  "paint": [
    {"material": 1, "radius": 112, "opacity": 0.9, "points": [[-320, 260], [-210, 320]]}
  ],
  "zones": [
    {"kind": "city-old-town", "radius": 112, "density": 85, "seed": 15, "points": [[-320, 260], [-210, 320]]}
  ]
}
```

City materials are Concrete (0), Old stone (1), and Weathered asphalt (2).
Meadow uses its own palette. Material 3 erases; a zone stroke can choose kind
`erase`. Put the actual course coordinates and desired district keys in the
recipe. Keep the recipe and any personal course outside version control.

```sh
# Validate the recipe and produce two local unsigned imports without Chromium.
node qa/visual/district-review.mjs --track course.trackforge --recipe recipe.json --recipe-only
# Capture the same original and painted track, in both lighting modes.
CHROMIUM_PATH=/path/to/chromium node qa/visual/district-review.mjs --track course.trackforge --recipe recipe.json --compare-source --out qa/results/city-review
```

The command verifies signed input before creating unsigned local copies. It
preserves the course fields, excluding signed challenge metadata, uses the
actual paint and zone strokes, and re-imports each result through the production
parser. It rejects unrecognized materials and zones, overflowing strokes, and
appearance layers dropped during import. A review never edits or re-signs the
source file. The report verifies the source hash and records generated copy
hashes plus counts. The capture pass shares one Vite instance and browser, but
each scene imports into an isolated browser context. `--view`, `--viewport` and
`--measure` use the scene-check options. The default captures only the painted
copy with both lighting modes; `--compare-source` adds the matching original.
The report validates matching browser version, settings, camera, starting grid
and each copy's course fingerprint. The gallery lets you inspect actual editor
and starting-grid screenshots; it does not prove all districts were visible in
the starting grid, subjective art quality, or mobile frame pacing.

## Local race preview loop

Use the local visual preview runner rather than rebuilding, publishing, or
manually navigating race menus after each change. It uses the existing Vite-only
QA bridge, normal keyboard inputs and canonical route geometry. Browser contexts
are temporary, and external HTTP requests are blocked. Imported tracks must be
race-ready; the existing editor can remove trailing road on the temporary copy,
but the source export is never edited and game validation is not bypassed.

```sh
# Capture a baseline, edit locally, then compare at the same route position.
node qa/visual/race-preview.mjs --track 'Greenway GP' --progress 0.45 --out qa/results/lake-before
node qa/visual/race-preview.mjs --baseline qa/results/lake-before --out qa/results/lake-after

# Import a saved track; use HD when inspecting final artwork.
node qa/visual/race-preview.mjs --file path/to/valid-course.trackforge.json --lighting night --weather thunderstorm --size hd

# Reuse a running dev server for quick HMR iterations (separate terminals).
npm run dev -- --host 127.0.0.1 --port 4174 --strictPort
node qa/visual/race-preview.mjs --url http://127.0.0.1:4174 --seconds 8
```

Open `index.html` in the output directory for a lossless final screenshot,
recent timestamped compositor frames, actual route position, race time, and the
existing race-performance measurements. A baseline reuses its scenario and
targets its recorded route position; track fingerprint, settings and starting
grid must match before timing comparisons. Seeded starts are repeatable but
live inputs, rival contacts and capture cadence can vary; this is not a
pixel-identical replay or physical Android FPS measurement. For a lighter CPU
diagnostic, use `--frames 0` on both runs and at least eight race seconds. Use
`--software` on CPU-only hosts. The browser can be selected with the existing
`TRACKFORGE_CHROMIUM_EXECUTABLE` variable; otherwise install Playwright Chromium
(`npx playwright install chromium`).

Outputs default to ignored `qa/results/race-preview/` folders. Existing folders
are never overwritten. A missed target or browser error exits nonzero. The
fast tooling contracts run with `node --test qa/visual/*.test.mjs`.
No new mandatory browser or build step is added to CI. Full-race AI/physics and
physical-device performance QA remain separate.

### Parallel previews and track builder checks

Workers share one loopback server. Each case launches a fresh Chromium process
and releases it on completion or failure. If a renderer crashes, the remaining
cases can still run. Drafts stay in temporary browser storage. No personal
profile or cloud account is used.

```sh
node qa/visual/race-preview.mjs --batch qa/visual/editor-cases.json --workers 2 --out qa/results/builder-first
node --test qa/visual/*.test.mjs
```

Add `--software` for a CPU-only host. Open `index.html` for the gallery or
read `batch.json` for results in manifest order. Use a new output directory.
Each case keeps its own report, images and any failure details. A failed
case does not cancel its siblings. The process exits nonzero if any fail.

The four sample cases start from a blank draft, draw two halves of a loop
with touch or mouse events, and verify closure, automatic checkpoints and
one undo per stroke. They check redo, switch from Road to Props, select
every available tool and place one themed prop. Each case saves the draft,
starts the race and steers the saved route using the preview driver. Compare
`blank.png`, `first-turn.png`, `circuit.png`, `props.png` and `final.png` to spot
an unexpected grid, unfinished textures, clipped labels or an obscured car.
Two strokes close the example circuit. Saving and starting a race still use
the usual controls. The check exercises one placement per case.

For a broader pass, save this array as JSON and pass it to `--batch`. It
expands to 64 cases. Each array appends the chosen value to the ID in editor,
surface, size and input order. One matrix can generate up to 96 cases.
Use a unique ID for every resulting case.

```json
[
  {
    "id": "builder",
    "editor": ["grass", "cityscape", "desert", "kids-room"],
    "surface": ["street", "dirt", "ice", "mixed"],
    "size": ["portrait", "phone"],
    "input": ["touch", "mouse"]
  }
]
```

Use `"size": "hd"` for desktop. In a mixed batch, set track, file, lighting,
weather, seconds, progress and frames on the individual race entries only.
A racing-only manifest can use `--baseline` pointing to a previous batch with
matching IDs. Editor cases do not accept race baselines.

```json
[
  { "id": "grass-turn", "track": "Greenway GP", "progress": 0.45 },
  { "id": "wet", "track": "Greenway GP", "weather": "thunderstorm", "lighting": "night" }
]
```

The default is one worker. `--workers` accepts 1 through 8 for an explicit
opt-in on a roomy host, capped by case count, allotted CPUs and available
memory. HD cases reserve more memory. Parallel jobs omit CPU timing. Use
`--workers 1` on an idle host for timing comparisons.

### Shared-host visual QA admission

The scene-check, district, course-renderer, atlas, paint, menu, race-preview
and race-sun CLI captures share `qa/visual/resource-guard.mjs`. On Linux they acquire a single
per-user file lease with util-linux `flock` **before** starting Vite or
Chromium. The kernel releases the lease if the runner exits or crashes; the
empty lock file is not a stale lease and must not be deleted. A waiting job
fails with an actionable message after 120 seconds instead of starting another
browser. The capture then checks at least 3 GiB available RAM, 512 MiB free
temporary storage, and 512 MiB free space on the output filesystem. These are
conservative admission floors, not runtime guarantees. Other platforms run
the resource check and default to one batch worker, without a cross-process
lease. Recipe-only district reviews do not launch Chromium and remain exempt.

Use one verified clone and lightweight worktrees for independent branches.
Where the lockfiles and runtime versions match, reuse one read-only dependency
installation per lockfile rather than duplicating `node_modules`. Guarded
local Vite servers use a separate ignored `qa/results/.vite-cache` per
worktree instead of writing into the dependency tree. Do not run
full builds or compiler scans alongside screenshot batches on a constrained
host. Prefer a disk-backed checkout/output over RAM-backed `/tmp`; set `TMPDIR`
to a disk-backed directory with adequate free space when available. Reuse the
existing single-browser gallery sessions and close contexts after each case;
race-preview intentionally recycles its browser per case for crash isolation
and texture-memory reclamation. Do not delete another task's artifacts or
checkout; remove only completed task-owned scratch and redundant generated
reports after publishing needed evidence. If admission fails, release resources
or move the task to a roomy CI runner rather than blindly retrying Chromium.

This guards the local visual CLI, not every arbitrary Playwright process.
Keep direct browser smoke tests and resource-heavy compiler runs serialized
with local visual captures. Existing CI shards remain independently scheduled.
Run `node --test qa/visual/resource-guard.test.mjs` to verify the admission and
Linux lease contract without launching Chromium.

## Drive directly from a draft

```sh
node qa/visual/race-preview.mjs --batch qa/visual/editor-test-drive-cases.json --workers 2 --out qa/results/editor-test
```

Use `--software --workers 1` for a memory-constrained software renderer.
Set `testDrive` to `partial` for one stroke or `closed` for a complete lap.
Use `launch` with `drag` to target a point on the road or `tap` to start at
the grid. Omitting `testDrive` keeps the usual save-and-race journey.

The drag cases try a cancelled drop, then compare the on-road preview with
the actual start pose. Both paths steer the car, return with **Edit**, and
check the draft, camera, tool selection, undo and redo, and saved library.
Inspect the first frame and the return frame for missing road materials.
When checking on a device, also try a drag over water, a split and the last
two road widths before the end. An unsafe drop should leave you in the editor.
The one-second camera approach respects reduced motion, comfort camera and
fixed zoom settings. The normal race countdown remains separate.
