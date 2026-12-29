# Race performance baseline

Options → Display → Show FPS enables a compact live frame-rate indicator during races. It is off by default, persists across sessions, and samples actual race render submissions once per second while the race is running. It stops sampling on pause, when the page is hidden, and when the HUD is destroyed. The indicator is a live approximation, not a substitute for frame interval percentiles or GPU profiling.

## Results screen lifecycle

Results use opaque static artwork. Once the finished race is covered by the results overlay, keep session advancement (including rival finish updates and diagnostics) unchanged, but do not update the race camera, ground, vehicle, effect, lighting or weather presentation or draw the race camera. Restore camera presentation on leaving results or starting another race. Do not mount the race HUD beneath the results overlay. These are presentation optimizations, not changes to the simulation or replay contract.

## Imported track editor profiling

Use the opt-in SSR profiler to separate JSON import, domain geometry, terrain
mesh compilation, and representative editor mutations for a saved or imported
track. It accepts either a Track Forge export wrapper (`{ "track": ... }`) or
the track object directly and prints one JSON report:

```sh
node qa/perf/track-profile.mjs path/to/track.trackforge.json
```

The report includes JSON parsing and `decodeTrack`, cold and warm
`TrackGeometryService` lookups, full and overview terrain presentation builds,
a 16-cell terrain paint and a one-point move, plus geometry rebuilds after each
edit. Timings are single-process Node/Vite SSR samples; they exclude Vite module
startup, Phaser rendering, browser layout, GPU work, and pointer sampling. They
are useful for finding expensive domain stages, not for claiming an editor FPS
or device improvement. Compare the same file, Node version, and machine before
and after changes. Use browser/device profiling for rendering and interaction
latency.

Run its focused contract test with:

```sh
node --test qa/perf/track-profile.test.mjs
```

To isolate editor diagnostics and chrome construction, use the Node/jsdom
component profiler with the same track and iteration counts for both runs:

```sh
node qa/perf/editor-chrome-profile.mjs path/to/track.trackforge.json --iterations 100 --warmup 20 --no-cache
node qa/perf/editor-chrome-profile.mjs path/to/track.trackforge.json --iterations 100 --warmup 20
```

It reports unchanged and changing editor inputs separately. The uncached
diagnostics timing is reported independently from the full chrome timing;
the latter uses the host's single-entry diagnostics cache unless `--no-cache`
is set. These measurements exclude browser layout, rendering, input and device
frame pacing; use the browser editor-drag profiler and Android measurements
to assess player-visible performance.

Record City Harbor in both lighting modes and use daytime for Rally and Sandy
Beach. Use the same saved track files before and after a change.

| Track | Lighting | Mode |
| --- | --- | --- |
| City Harbor | Day | Normal Race or Race AI, as offered |
| City Harbor | Night | Normal Race or Race AI, as offered |
| Rally | Day | Race AI |
| Sandy Beach | Day | Normal Race or Race AI, as offered |

Choose Blue, Arcade, Normal difficulty and Dynamic zoom on. Use two laps for
closed circuits and one run for point-to-point tracks. Each race should report
four cars. Keep audio settings fixed and leave the controls untouched for the
first five seconds after **GO**.

1. Reload the app, open Race Setup for the track and choose the lighting and mode
   from the table. Leave the flyover playing for five seconds after setting
   those options, then press **Start Race**. Save this as the first-run capture.
2. After the capture completes, use the race menu to **Abandon Race**, then return to Home from the results. Open the
   same Race Setup again, apply the same settings, and press **Start Race**
   after the same five seconds of flyover playback. Save this as the warm run.
3. Capture three pairs per scenario on each build. Compare the median of the
   three first runs and the median of the three warm runs separately.

## Race graphics quality

Options → Display → Graphics quality changes the race canvas backing density:
Low = 1×, Medium = min(device pixel ratio, 2), High = native device pixel ratio
(at least 1). The setting is persisted, defaults to Medium, and is applied
when a new race scene starts. The editor and menu stay at 1×. CSS dimensions,
logical camera framing, world geometry, culling budgets and DOM steering
coordinates stay independent of the backing resolution. No extra physics work.
Compare identical tracks and frame timings at each quality level on Android.
Higher settings increase fill rate and framebuffer memory; Low is the fallback.

## Race frame rate limit

Options → Display → Frame rate limit offers 30, 60 and 120 FPS (default).
The device-local setting applies immediately, independently of graphics quality.
The browser/display remains the upper bound; a device cannot render faster
than its refresh rate or its workload permits. Non-divisible refresh rates
may alternate between vsync intervals.

Keep Phaser's ordinary display callbacks, scene updates, input and raw
simulation delta unchanged. The race adapter skips only presentation and
canvas submission on ineligible vsyncs, with a phase-preserving deadline and
no catch-up draws. Camera and weather consume the elapsed presentation time.
Menu/editor updates remain unchanged. The HUD counts actual race submissions.
No verifier, gameplay tick, replay or track format changes. The update-only
prefix mirrors the pinned Phaser Game.step; recheck it on Phaser upgrades.

Home and a paused solo race hold the last submitted frame once the target
scene is active. Phaser still processes updates, audio, input and scene
transitions. Resize, context restoration, returning to the foreground,
changing paused preferences and taking a snapshot can request a fresh
frame. Nearby's pause menu keeps the shared race live.

Compare 30/60/120 on 60 Hz and 120 Hz Android devices, with the same track,
quality, weather and inputs; inspect frame interval percentiles and CPU/GPU
cost. Synthetic pacing tests are not physical-device performance evidence.

## Lightweight setup flyover

Race Setup and Nearby use a fixed 1× preview canvas, independent of race
quality, cached base-resolution ground tiles, simplified terrain runs and
water contours, and vector road surfaces. No detailed race bitmap layers,
road texture strokes on open roads or projected car/tree/prop/bridge shadows
are painted. Keep the camera, car artwork, bridge geometry, scenery and
day/night palette. The view lazily retains at most two prepared renderers
(one per lighting mode) for its current track and geometry; changing car or
ghost mode does not rebuild terrain or road data. Dispose the cache on view
destruction. Race atlas and race/editor quality remain unchanged.

For Android verification compare cold/warm Race Setup frame pacing and touch
latency on the same track and graphics setting, while scrolling, switching
cars, and toggling day/night. This component policy bounds backing pixels and
avoids race bitmap work; it does not by itself establish an Android FPS result.

## Race camera and countdown presentation

The normal race camera shows the player one third of the logical viewport
height up from the bottom. Project the forward offset using the current
camera angle and displayed zoom so that the car stays in place through
turns and the start sequence. Keep the smoothed lateral preview and apply
impact shake last. The initial bitmap window uses the same framing.

With Dynamic zoom enabled, all races including Cups open at twice the
driving zoom. The pullback follows the remaining race countdown and ends
at green. Longer Nearby waits hold the opening view. Fixed zoom, reduced
motion and Comfort camera skip the pullback. Comfort retains its own
position response. Keep countdown cues above the car on short screens.

The local countdown does not consume time before the first RaceScene update
has reached Phaser's post-render event. During the countdown only, each
display frame contributes at most 100 ms, so loading stalls cannot skip an
entire cue or release the cars before the player can see the start. The
running simulation retains its existing raw-delta and fixed-step policy.
Nearby continues using its shared monotonic start time, not this local
presentation clock. RaceSession emits the initial local audio cue only on
the first positive countdown advance after that render gate, once per run.
Loading, paused frames and zero-time advances do not emit the beep.

## Startup and race atlas preparation

The title screen waits for shared artwork, Phaser readiness and the
last-played circuit's selected lighting atlas (the first official circuit
on a fresh installation). The percentage is weighted by startup phase,
then counts completed atlas tiles and registered pages; it is not an ETA.
The title action is hidden until completion. Errors retain the retry path.

Shared source images still load and validate at boot for offline use.
Each selected environment builds its own ground, lighting and road materials
on demand. The editor, flyover and race share these cached surfaces. The
immutable ground base and sprite sheet use Phaser textures without retaining
an additional CPU pixel array for queries.

The race atlas uses one resumable preparation slot per texture manager.
The flyover prioritizes the atlas at background priority with a 3 ms budget.
Title loading and local race preload check an 8 ms budget between steps.
A single tile or texture upload can exceed the budget. During loading,
the HUD shows the atlas percentage separately from live countdown cues.
Phaser waits for the remaining work and image files before creating the
scene. Shutdown cancels outstanding work. Nearby and editor test drives
retain their original start paths.

If a lighting normal map cannot load after the title is ready, the race
logs a warning and uses diffuse daylight or the static wet-road finish
for that run. The next preload retries the missing image. Graphics
preferences and Content Studio's strict sunlight validation are unchanged.

Registered pages survive scene shutdown for a same-geometry and lighting
restart. Geometry identity, environment or lighting changes retire the old
slot. Its pages are removed after the last scene releases them.
The existing 128 MiB per-atlas page budget and resolution policy are unchanged.
Do not eagerly bake every saved circuit or both lighting variants.

Race setup uses the existing 3 ms scheduler to prepare painted scenery after
ground paint. Placement yields between groups of cells and spacing checks.
Each static tile and animation frame is a separate step. Start takes over the
same work, including partially drawn animation sheets. Only the live race
binds sprites. Leaving setup releases the preview. A lighting, motion,
geometry, obstacle or active-zone change invalidates its work.

Reopening a saved track can return a new array of the same roadside cells.
All four environments reuse partial or complete road pages when geometry
identity, lighting, environment, baked weather effects and the ordered output
of `roadsideZones` match. Compare position, kind, density and seed for each
cell. At night flat circuits without painted edge lines share road pages
between wet and dry weather. Ground texture, bridge tint and reflections
still follow the selected weather.
In the two-tile Cityscape and Kids’ Room tests, preparing and reopening the
track took two tile bakes in total, down from four after a complete preview
and three after an interrupted preview. A changed roadside retires the old
pages once the last active scene releases them.

In Desert, only Strip cells change the promenade.
Keep the 10 MiB artwork cache, 22 MiB static scenery
budget, existing density and animation cadence. Padded sprites stay bound,
while the rotated camera test hides offscreen buildings and bulbs.

Desert keeps only the latest completed placement for a rematch, weakly
keyed by geometry. For up to 8,192 painted cells, another read of the
same circuit can reuse the layout and finish a pending preview. Ordered
zone cells, tree and prop positions and scales, and prop kinds must match.
A lighting or motion change still rebuilds the artwork. The layout holds
positions and styling without retaining textures or canvases. Race tiles
within this cell limit are trimmed before upload. The four-pose sheet
is packed only if the result is smaller. Count uploaded RGBA bytes
separately from temporary canvas and driver memory.

For a night comparison use the same painted export and an 844 × 390 viewport
at Medium. Measure immediate Start separately from five seconds in setup.
Reload and use Race again to exercise the saved-track path. Record title time,
Start to visible countdown, texture creation before and after Start, and
moving frame times. Compare the pixels of every tile and animation frame,
including the grid. On Galaxy S25 check the 8.33 ms frame budget with a 120 Hz
display and a sustained drive through the resorts.

Measure cold title readiness, first race start and same-circuit restart
separately on Android, using the same track and graphics settings. Startup
preparation shifts work earlier; reuse avoids repeated baking. Device
measurements are required to quantify the improvement.

## Visual frame pacing and high-refresh motion

Race physics stays fixed at 60 Hz for deterministic handling, collision,
multiplayer and recordings. `RaceSession.presentationState()` is a **render-only**
view: it blends the two most recent simulation poses using the remaining
fractional fixed-step time. Phaser's normal `requestAnimationFrame` display
loop may draw at 30/60/90/120+ FPS; it is **not capped at 60 FPS**. Drawing
never advances simulation or publishes extra race snapshots. Interpolation
resets on restart, pause, manual recovery and automatic recovery/teleport.

The render-only view also supplies fractional race elapsed time, speed and
slip. Local replay ghosts sample that same elapsed time; the authoritative
ghost snapshot, standings and timing remain on the fixed step. Water, storm
lightning, exhaust pulses and live particle motion use the presentation clock
while their underlying effect emissions stay fixed-step. The normal camera
eases into steering, road heading and curve response through quiet bands
instead of switching angular velocity on at a threshold. Comfort mode,
maximum rotation, framing and physics are unchanged.

Do not enable pixel rounding on the rotating, fractionally zoomed race camera
or force `setTimeout` as a pacing workaround. Do not request Android 120 Hz or
pick a default FPS cap based on desktop benchmarks: Android may impose a
display cap and higher refresh rates cost battery.

To verify visually, drive at high speed on City Harbor daylight and night,
Rally and Sandy Beach with dynamic zoom on and off, ideally on both a
60 Hz and a 90/120 Hz device. Watch whether the car **and its shadow, lights,
topper and camera** move smoothly, including steering, ramps, restart and
recovery. Compare actual `frameIntervalMs` p50/p95/p99 and recording setup
with the same device and track. A 30 FPS mode is desirable only if its
presentation times are evenly paced (about 33.3 ms apart on a 60 Hz panel);
do not treat an unverified `fps.target` setting as a limiter or an energy
optimization. Measure temperature, energy use and thermally sustained FPS on
physical Android devices before enabling high-refresh native requests.

## Physical Android debug APK

Build an instrumented debug APK locally using the Android prerequisites in the
[README](../README.md). Install it on a spare device or update a local build that
uses the same signing key and an equal or lower version code.

```sh
npm ci
VITE_TRACKFORGE_RACE_PERF=1 npm run android:apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

On PowerShell set `$env:VITE_TRACKFORGE_RACE_PERF = '1'` before running
`npm run android:apk`.

Open Track Forge on the phone. Connect with USB debugging and open the
`https://trackforge.local` WebView in desktop Chrome's `chrome://inspect/#devices`.
In its console, set `location.search = '?racePerf'` to reload with profiling
enabled. Import any missing saved tracks through **Race → Import Track**.

Press **Start Race** from Race Setup and leave the game in the foreground.
Once the capture has completed, copy the result from the WebView console.

```js
copy(JSON.stringify(window.__trackForgeRacePerformance.report(), null, 2))
```

Compare results with `status: "complete"`. Pausing, backgrounding, or reaching
the finish during sampling interrupts the capture. Keep the device, Android and
WebView versions, display refresh rate, and build commit with the JSON. Use
`location.reload()` before each new pair to retain the benchmark query.

## Mobile Chromium smoke test

The shared Playwright profile now uses 1× pixel density; compare browser samples only at the same device scale factor. Historical high-DPI results are not directly comparable.

Use the existing mobile browser harness to capture the same JSON with the Pixel 7
emulation in an 844 × 390 viewport. The default run uses Starter Circuit.

```sh
npm ci
npx playwright install chromium
npm run qa:mobile -- race-performance
```

For all four scenarios, place the exports in a local directory with filenames
`City-Harbor.trackforge.json`, `Rally.trackforge.json` and
`Sandy-Beach.trackforge.json`. The harness selects tracks by their imported
names.

```sh
TRACKFORGE_RACE_PERF_TRACKS=/path/to/exports npm run qa:mobile -- race-performance
```

This is an **opt-in diagnostic**, excluded from routine CI browser shards. Set `TRACKFORGE_PERFORMANCE_QA=1` when explicitly invoking this test under CI (normal local invocation does not need it).\n\nOpen `race-performance.json` in the benchmark test attachments. The
export-based scenarios use the first-run and warm-run procedure and attach
`race-performance-first.json` and `race-performance-warm.json`. Add
`--repeat-each=3` for three capture pairs per scenario. Use the physical device
runs to compare against the performance targets.

## Report fields

| Field | Measurement |
| --- | --- |
| `startToCountdownMs` | Setup button click to the first Phaser post-render with a countdown cue shown in the race HUD |
| `frameIntervalMs` | Elapsed time between successive Phaser frame timestamps that reached post-render while racing |
| `raceUpdateMs` | Time in the race scene update, including simulation and drawing command preparation |
| `simulationMs` | Time around input preparation and the race session advance, including fixed steps and synchronous subscriber work |
| `renderSubmissionMs` | Time from Phaser pre-render to post-render, including scene drawing and renderer submission |
| `cpuFrameMs` | Sum of race update and render submission for each recorded frame; excludes asynchronous GPU execution and work outside these stages |
| `cpuIntervalMs` | CPU time for the submitted frame plus race updates that ran since the preceding submission |
| `skippedUpdateCount`, `skippedUpdateMs`, `skippedSimulationMs` | Count and cumulative CPU times for updates without a draw during sampled intervals |

The sampled fields give nearest-rank p50, p95 and p99 in milliseconds.
Both CPU fields also give the mean. Rank the paired sums. Race update
already includes simulation. In frame diagnostics, `skippedUpdates` aligns
with `frames`. Each entry is null or a count, update time and simulation
time in the order given by `skippedUpdateColumns`. The downsampled report's
`frameSummary` includes totals for all recorded intervals. The
sample starts after the first running frame and spans five seconds or 2,048
samples, whichever comes first. Rendering timings are on the WebView thread.
On physical Android, aim for warm Start → countdown under 500 ms. On a 60 Hz
device, aim for frame p95 below 20 ms and frame p99 below 33 ms.

## Mobile launch and idle checks, December 2026

Compared with `53f982fae` on the same Windows host using production bundles,
Chromium 159 with SwiftShader, Pixel 7 emulation at 844 × 390, 1× density,
Medium graphics, Harbor Grid and four cars. The same seed and two-lap
normal setup were used for each run.

| Check | Before | After |
| --- | ---: | ---: |
| Title ready, median of 6 and 7 fresh contexts respectively | 2,718 ms | 1,989 ms |
| Longest startup task, median | 419 ms | 262 ms |
| Immediate night storm Start to countdown, median of 3 | 926 ms | 801 ms |
| Longest task starting between the tap and first countdown frame, median of 3 | 785 ms | 196 ms |
| Home draws / clears over 3 s | 181 / 181 | 0 / 0 |
| Solo pause draws / clears over 3 s, clear day | 1,419 / 129 | 0 / 0 |
| Solo pause draws / clears over 3 s, night storm | 2,280 / 95 | 0 / 0 |

Three additional fresh runs after the offline fallback and countdown
handoff changes confirmed a median 1,995 ms to title, 799 ms from Start
to countdown and a 198 ms longest launch task. The median storm frame
interval p95 remained 50.1 ms on this software renderer.

Tap Start as soon as the flyover controls appear after changing the
lighting and weather. Observe browser long tasks alongside
`startToCountdownMs`. For idle checks, count calls only on the Phaser
canvas after a one-second settling period. Active race controls recorded
2,407 daytime and 2,578 storm draw calls in three seconds. After five
seconds of preview, warm rematch spot checks took 149 ms (day) and 52 ms
(storm). Physical Android frame pacing, GPU time and power still need
device measurements.

The HD base and sheet no longer cause 1024² and 1544 × 772 setup readbacks,
avoiding 8.55 MiB of duplicate RGBA arrays. The separate sun bake still
reads two images. Daytime ground and road material canvases for a single
theme represent 6.25 MiB at startup, down from 58 MiB for all variants
including snow. These are calculated pixel sizes. Source downloads remain
unchanged and these figures do not measure total memory.

In Node 26.14.0, 100 saved circuits with five scores each plus eight
official circuits took one storage read per library snapshot instead of
108. Median time over 11 timed pairs after two warmups fell from 29.11 ms
to 0.74 ms with in-memory storage. A synthetic 30 FPS cap on a 60 Hz
clock recorded all 600 ms of assigned simulation work across 150
intervals, with 150 ms on drawn updates and 450 ms on skipped updates.

## Sandy Beach terrain culling comparison

On the supplied Sandy Beach export, import the track and use **Remove extra
road** before saving. The repair retains the first 21 road controls and the
original terrain, trees, and scenery. With the export-based browser harness,
the repair is applied automatically when offered.

A three-pair comparison in headless Chromium with SwiftShader, Pixel 7 emulation,
and the 844 × 390 viewport produced the following medians of per-run p95s:

| Warm run metric | Before | After terrain culling |
| --- | ---: | ---: |
| Frame interval | 66.7 ms | 50.0 ms |
| Render submission | 19.6 ms | 11.6 ms |

The baseline frame p95 ranged from 50.1 to 300 ms, showing substantial host
and software-rendering variation. These numbers demonstrate the harness and
an observed reduction in this environment; they do not establish Android GPU
performance. Repeat the documented physical-device protocol for device targets.

## Race prewarm failure diagnostics

Optional presentation prewarming runs in short deferred slices before the race. If a texture or geometry prewarm fails, it now emits a bounded console error with the original exception and stops that prewarm job. The normal synchronous rendering path remains available; an exception is **not** evidence of a successful prewarm. Record the track, lighting, platform and console error when investigating first-frame stalls. Do not hide the error or reduce rendering quality to make the log disappear.

## Papou night-race stutter investigation

The reported course contains 36 authored road points, 2,627 terrain cells
(2,082 hill and 545 water), 16 trees, a long elevated segment, and night
lighting. The previous static-tree fix does not address per-frame lamp halo
commands. Each visible lamp previously added five circle commands and five
style changes on every frame, even though its transform and colors are fixed.
The race now constructs those same commands once in additive batches of eight
lamps, using bounds that cover both the road halo and the fixture. Existing
padded static culling controls visibility; only moving vehicle lights are
regenerated each frame. This reduces CPU-side command construction, not
necessarily the GPU geometry submission cost of Phaser Graphics.

This is an identified redundant workload, not a confirmed root cause of the
reported two-to-three-second cadence. Reproduce on the same Android device in
both lighting modes, dynamic zoom and audio fixed, for at least 30 seconds of
active driving. Inspect frame-time spikes, GC, and render submission separately.
The current five-second benchmark is insufficient for a robust periodic-stall
comparison. Do not claim a measured FPS improvement until a matched capture
exists.

### Meadow bitmap tile uploads

Meadow road, terrain and bridge bitmap layers queue missing textures through
one post-render scheduler, uploading at most one tile per display frame. Tiles
intersecting the current render window have priority; each layer may retain up
to eight camera-forward prefetched tiles within the existing 48-texture limit.
The existing vector road and terrain rendering remains underneath as the
fallback while bitmap tiles are pending or when the viewport exceeds the tile
budget. This bounds texture uploads and memory but does **not** guarantee that
the initial camera area is fully textured before the countdown starts, nor
does it establish a performance improvement. Verify startup readiness, camera
movement and equivalent before/after captures on the target device before
making either claim.

### Kids' Room static toy curbs

With the race atlas available, Kids' Room curb bricks, shadows and studs are baked
into small viewport-culled textures at setup. They use the original depth and
paint order. The curb bake allows up to 2,048 pixels per side and 8 Mi pixels
across all curb textures. A group that exceeds either limit
uses the existing Graphics path. Generated textures are removed on race-scene
shutdown.

A local Playroom Clover normal-race capture in headless Chromium with SwiftShader
(844 × 390) measured render submission p50/p95/p99 at 30.3/44.0/46.1 ms before
and 1.9/2.7/3.2 ms after. Frame interval p99 changed from 133.3 to 33.4 ms, and
Start-to-countdown changed from 731 to 428 ms. This single-pair comparison has
host noise. Physical-device validation remains pending. A race
screenshot confirmed the brick pattern remains visible after rasterization.
Repeat matched captures, preferably in multiple pairs, and verify on a target
device before making device-performance claims.

### Startup readiness and frame-budgeted bitmap streaming

The race scene prepares the initial player camera's padded bitmap window
synchronously during scene creation, before its first rendered countdown frame.
Only current-window tiles are warmed; forward prefetch remains deferred. This
can increase Start-to-countdown latency on a cold track, so measure that metric
alongside driving frame intervals. The vector overview remains the intentional
fallback when a window exceeds the texture cap. No simulation clock or nearby
countdown protocol is changed.

During driving, canvas painting and GPU registration run on separate display
frames. The scheduler checks elapsed CPU frame time at post-render against
the observed frame interval (capped at the 60 Hz interval) with 3 ms reserved.
This is an admission budget, not a hard deadline: individual canvas painting
and GPU registration cannot be preempted, and a persistently overloaded device
may defer work until a frame has room. Current-window work outranks prefetch.
The original 48 GPU texture cap remains strict. Offscreen GPU textures are retained until the existing 48-tile-per-layer cap
requires eviction; CPU canvas caches remain bounded separately. No eager
retirement during spare frames. Static road culling
is unchanged while bitmap selection refreshes on quantized heading and tile
window changes. The editor skips tile enumeration when its grid is unchanged.

Compare the same Papou track, lighting, car and device for 30–60 seconds of
active driving, cold and warm, including turns. Record p95/p99 frame intervals,
spikes over 33/50 ms, startup latency and Android memory pressure. The component
tests establish scheduling behavior, not a measured device improvement.

To benchmark one specific exported track in the browser, set
`TRACKFORGE_RACE_PERF_TRACK` to its path. The test imports it and records cold
and warm runs in daytime, using the imported track name:

```sh
TRACKFORGE_RACE_PERF_TRACK=/path/to/Nj.trackforge.json npm run qa:mobile -- race-performance
```


## Editor point-drag invalidation

The Move Points tool stores the candidate position in the pointer gesture.
During the drag, it overlays up to four neighboring spline spans and the
moving handle on the committed world. The overlay uses authored controls and
the same spline as the road builder. Control spacing, elevation, bridge
profiles and crossing geometry are resolved for the committed edit.

Release submits the final point once through the regular edit and validation
path, with one undo entry for an accepted move. Pointer cancellation and pinch
discard the overlay. Terrain, road, bridge and DOM state can be reused during
the drag because the draft stays committed until release.

Run the editor-specific diagnostic against a private exported track without
committing that track to the repository:

```sh
TRACKFORGE_EDITOR_PERF_TRACK=/path/to/Nj.trackforge.json npm run qa:mobile -- editor-drag-performance.spec.mjs
```

The browser benchmark uses **Save As** to create an editable copy of an
imported export. If the copy has a recoverable road tail after a closed
circuit, it applies **Remove extra road** before timing the drag.
Use `TRACKFORGE_PERFORMANCE_QA=1` instead for a synthetic 18,268-cell fixture.
The report records idle, 24 live pointer moves, and release separately, with
frame intervals and terrain/world/geometry/DOM call counts and CPU timings.
Compare identical browser/device/viewport/track runs before and after changes;
there are no wall-clock CI assertions. The existing road-edit browser test
checks preview, world rebuild and terrain redraw counts independently of timing.

## Papou daytime stutter — 98-second capture

10,569 frame intervals: median 8.3 ms, p95 8.4 ms, p99 33.4 ms,
89 intervals above 50 ms and 22 above 100 ms; worst 308.2 ms. The worst
stall follows a frame with only 13.7 ms of measured update + render submission.
The largest stalls cluster in seconds 5–20, beyond the default five-second
smoke benchmark. The cause is not established by the current CPU timings.
The streaming scheduler previously retired textures above eight unused tiles
even when below its existing hard cap, forcing unnecessary recreation on return.
Retain them until actual capacity pressure. GPU and CPU limits are unchanged;
average resident memory may increase. New replay diagnostics attribute deferred
canvas painting and texture registration (including capacity-driven eviction)
to the preceding rendered frame. Measure the following frame interval and
compare both laps on the same device; GPU completion remains unmeasured.

## NJ race: eliminate runtime material streaming

Android build 1827.1 captured 24,540 frame intervals over 367.9 seconds.
Fully resident terrain: median 8.4 ms; partially resident: 16.7 ms; no visible
terrain texture despite pending tiles: 24.9 ms (4,311 frames). A terrain upload
lasted 85.9 ms, immediately before a 100 ms interval. The streaming scheduler
requires spare CPU time; expensive vector fallback draws starve it, so missing
textures can persist. The race now bakes immutable sparse road, terrain and
bridge tiles into atlas pages before gameplay. Only sprite selection changes
as the camera moves. Remove duplicate terrain fill/ripple/slope/plateau/shore
vectors when the complete bitmap atlas exists; retain projected hill shadows,
road shoulders and markings, bridge structures and vehicle depth ordering.
The 128 MiB RGBA page allocation budget includes gutters and page padding;
normal circuits retain native resolution and larger maps get a uniform
budgeted resolution rather than missing artwork. CPU canvas backing and GPU
copies can each consume memory; startup cost increases. Editor rendering is
unchanged. Verify on Android before claiming frame-time improvement.

## Complete static race material passes

Follow-up to the resident race atlas: the Android Face 2 ecaF capture still
spent a median 5.9 ms in render submission, with bridge-heavy windows at
7.5 ms. Bake the road shoulders and opaque base underneath the existing road
texture, and the complete bridge underlay/approach/deck/wall passes (including
projected shadows and pillars). Preserve the wall depth between lower and
upper vehicles and the approach depth below both. Projected hill shadows are
spatially tiled from the canonical projected contours before painting terrain.
The atlas path no longer allocates race road-ribbon, terrain or bridge vector
graphics. Road curbs, stripes, gates, lamps and dynamic vehicle/effect graphics
are unchanged. If bitmap art is unavailable, the original vector renderer
remains intact. The editor and flyover use the existing overlay source.
Additional material footprint shares the same 128 MiB page budget; the largest
tracks may have lower sampling resolution or longer preparation. Bridge wall
tile coverage is folded into the existing bridge-deck diagnostic group.
Verify render submission, frame tails, visual seams and vehicle occlusion in
matched day/night captures before asserting a performance gain.

## Physical-device multiplayer comparison

On the same APK, Android device, track and lighting, capture at least 60 seconds
of active driving in a solo race, a four-car AI race, then a two- and four-player
Nearby race. Keep display refresh rate and audio settings fixed. Export the
normal race file for offline runs and **Download diagnostics** from the Nearby
results screen on the host and each guest before starting a rematch.

Nearby exports include the same `performance` object as offline race exports:
frame intervals, simulation and render submission, presentation layer timings,
bitmap work, long tasks and device/build metadata. This is local data, not sent
to peers. The network report's `monotonicStartedAtMs` anchors its relative
network timestamps to the local monotonic clock used by frame diagnostics.
`performance` is null for lobby/failure exports or when the next round is being
prepared; never attribute an earlier race's frame timings to a new round.

Compare frame p95/p99, frames over 33/50 ms, vehicle and terrain CPU timing,
pose arrival gaps, skipped samples and effective receive rate. The target pose
rate is 30 Hz; arrival gaps are not round-trip latency or proof of radio packet
loss. Rendering submission does not measure GPU completion. Only actual
matched device captures establish whether the new artwork affects gameplay.

## Race particles

Native WebGL emitters own wind, soft puffs and occasional tire debris with a combined 180-particle pool (90 on Low); Low also samples half of the visual descriptors. Canvas keeps a lightweight Graphics fallback. Surface styling is presentation-only: desert uses sand-colored dust, ice uses soft powder, and wind is player-only. Existing race RNG draws are preserved; additional drift smoke and water splashes do not consume race randomness. Tire marks and vehicle physics are unchanged. Check Rally and Sandy Beach on Android for visibility and frame pacing before increasing density.

Phaser 4.2.1's hard `maxParticles` includes dead pooled particles, so it prevents subsequent emissions once the pool fills. Use `maxAliveParticles` for the same live budget and allow Phaser to reuse expired entries. Rear skid marks track both tire contacts independently, retaining a bounded 240 segments (the former 120-segment budget per tire). Recovery discontinuities must not create connecting marks across the map.

Race skid marks and particles retain the emitting vehicle's height layer at birth, using the same authored-support predicate as the vehicle renderer. Lower effects draw below decks and walls; raised effects draw above them. Native emitters lazily allocate a second height-layer pool per used shape but enforce the original combined live budget (180/90); retained inactive pool capacity can be higher when both layers have been saturated. Canvas follows the identical layer filter. Recovery HUD remains above structures.

## Victory fireworks

Gold race results use a short-lived, medal-card-sized Phaser Canvas particle scene (no additional WebGL context or race canvas readback). It plays once per race run, including a late-confirmed Nearby victory, and is disposed on navigation, split details, or animation completion. Low graphics reduces the live particle budget; reduced motion skips the animation. The effect never advances race physics or draws from race RNG. Verify the medal remains legible and frame pacing stays smooth on portrait and landscape Android before increasing the budget.

## Nearby host relay after local finish

Two four-player Android guest exports from build 2.0.2413.1 (2026-12-01) demonstrate a network lifecycle failure independent of render cadence. Easy: 4566 sampled frames, mean 120.0 FPS, frame interval p95 8.4 ms; the last pose from every remote slot was at approximately 33.06 s after GO, versus host finish at 33.12 s. Nj: 19962 frames, mean 119.6 FPS, p95 8.4 ms; last remote poses at 167.86 s, versus host finish at 167.81 s. The last guest finished 6.33 s after the host on Easy and 9.14 s after on Nj. The previous relay ran exclusively from the host's local race update, which stops after finish. Incoming active guest poses now drive a bounded host relay after finish, using the existing 30 Hz cadence, no new local pose or timer, and no packets when all racers are finished/left. Ranking and finish controls remain unchanged. This does not cure earlier radio stalls: the exports also showed maximum accepted pose gaps of 3.43 s and 13.59 s, plus native transient timeouts/drops. Validate on the same devices/tracks with a host finishing early; compare last accepted pose relative to each guest's finish, gap distributions, sample ages, prediction holds and frame intervals. A real-device after measurement is required before claiming an overall network performance improvement.

## Comfort race camera

Options → Display → Comfort camera is a local, opt-in setting on every platform,
including the pause menu. Dynamic zoom remains a separate, saved preference.
Comfort uses render-only angular velocity capped at
45°/s and angular acceleration capped at 180°/s², half the normal look-ahead
target offset, a gentler position response and no landing camera offset or
countdown zoom. Its fixed zoom is 1.18× on viewports with a short side up to 640
logical pixels, then scales proportionally with the short side without a fixed
upper cap. Full HD, QHD and 4K viewports of the same aspect ratio show the same
world coverage; the renderer's pixel ratio is excluded from logical dimensions.
It does not vary with speed or curves; resizing the viewport can change it. Keep recovery visibility
clamping, physics, AI, timing and score contracts unchanged. Legacy committed
preference snapshots default to normal mode. Validate tight bends and recoveries
on desktop and phone before further comfort tuning; closer framing can also
increase apparent translation speed. Disable the toggle to restore normal mode.

### Nearby delivery attribution (P0)

Compare both devices on the same build and round. JS pose counters include missed cadence deadlines (including bridge stalls), observed bridge-blocked deadlines, maximum dispatch gap and maximum native admission duration. Bridge-blocked deadlines are a subset/indicator, not additive packet loss. Native session counters separate pose/progress backpressure drops from rate-policy drops and count received pose/progress payloads before the JS bridge. Native pose batches count as one payload, not one per slot. Compare per-round JS sequences and receive gaps; neither sequence gaps nor native transient skips establish radio loss alone. No wire changes or increased send windows. Keep 30 Hz target and existing reliable-control behavior. Device verification: compare two phones on Face 2 ecaF, capture both ends before/after, report receive-gap p95/max, deadline/admission statistics and native drop deltas; do not claim delivery improvement from synthetic tests alone.

### Mobile race rendering and tire marks

The race renderer keeps a padded window of road, terrain and bridge tiles bound to images. Each frame it tests the entire tile against the rotated camera before drawing. The coverage counters count tiles intersecting that view, while the resident count still covers the entire baked layer. Lamp posts, checkpoint gates and road markings use smaller spatial groups, preserving paint order and the full extent of shadows and gate endpoints.

Grass, desert, cityscape and kids-room each pack the eight padded ground variants into a shared sheet for the selected environment, lighting and base layer. The HD base stays independent. Snow uses its existing ground repeat. The race setup flyover can prepare one variant per slice. A direct start completes any missing sheet synchronously. One idle sheet can be retained for a rematch.

WebGL prepares the existing 48 tire-mark surfaces at scene setup. Raw RGBA storage is 3 MiB at Low or Medium and 12 MiB at High, excluding driver overhead. Check cold start as well as driving time. Sample all competitors regardless of visibility. A painted patch can skip drawing only while the patch itself is outside the camera, with normal fading, expiry and eviction continuing. The separate rear-wheel skid segments keep their original bridge layer and limits.

For a device comparison, replay the same course and settings and collect fresh frame diagnostics on the same phone. Compare the fraction of frames over 12 ms, p95 interval, render submission, and lighting/weather spikes, especially over water and after drifting. On a 120 Hz display the frame budget is 8.33 ms. Software WebGL draw counts help isolate rendering work but cannot establish device FPS.

### Race-frame CPU pass

The reference is the three latest Block Cafe captures (build 5227, Medium,
Galaxy S25, daylight/clear, four cars). Mean update plus render submission was
2.43–2.53 ms per sampled frame (combined p95 3.6 ms; p99 4.3 ms).
Render submission averaged 1.76–1.82 ms, about 72% of the measured CPU
stages. The approximately 50% reduction target is a mean near 1.24 ms.
These are historical physical-device measurements, not a new device run.

The WebGL race draws static lamp bodies from the original painter at 16
texels/world unit (one 256² RGBA texture, about 256 KiB) and submits daytime
shadows as solid quads. The lighting palette, halo sprites, shadows, world
positions and culling bounds stay unchanged. In an isolated Chromium
26-lamp test (822 × 1782, 2.4 zoom, 0.37-radian rotation, 180 measured frames),
mean submission changed from 1.196 to 0.446 ms by day and 1.093 to 0.172 ms
at night. This measures only the lamp workload, not the whole race. The
original vector renderer remains for Canvas; the WebGL body has small edge
antialiasing differences. Textures are released on scene shutdown.

The existing rotated tile intersection test now applies to both the padded
ground overlay and HD base. Replaying the three camera traces reduced mean
submitted ground quads from 35.1–35.6 to 24.8–24.9; all intersecting tiles
remain drawn and the padded resident window is unchanged. Counts are not
timings. The render-only vehicle and camera interpolation avoids building an
ID map and an extra preview array, without changing fixed-step state or
recovery discontinuities.

An exploratory, matched three-pair diagnostic used Chromium/SwiftShader on the
same host, 844 × 390 Pixel 7 emulation, Medium, Blue, four-car racing,
fixed grid, normal difficulty, and the first five seconds after GO. It
included the built-in Harbor Grid and the exact imported Block Cafe course.
The browser harness explicitly opens the live preview before warming imported
tracks. The table gives the median of each run's paired CPU report, not a
sum of the stage percentiles. All 18 captures completed. This experimental
candidate also included GPU road-line batches and rasterized roadside signs;
both were subsequently rejected.

| Scenario | CPU mean (ms) | CPU p95 (ms) | CPU p99 (ms) | Submission p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Harbor Grid, day/clear | 2.694 → 2.639 | 4.2 → 4.7 | 18.4 → 15.4 | 1.2 → 1.1 |
| Harbor Grid, night/thunderstorm | 3.500 → 3.181 | 6.2 → 5.6 | 16.0 → 14.1 | 1.5 → 1.2 |
| Block Cafe, day/clear | 4.346 → 3.934 | 6.3 → 6.1 | 12.4 → 13.6 | 2.7 → 2.0 |

The median start-to-countdown costs increased 383 → 480 ms, 960 → 1018 ms,
and 338 → 398 ms respectively. A depth-level attribution run showed road-line
submission rising from 0.103 to 0.176 ms/frame, and the sign/scenery layer approximately unchanged
(0.077 to 0.082 ms/frame), despite fewer vector commands. Both changes were
removed rather than incur extra draw calls, texture memory or startup work.
The software-rendered host delivered about 27–38 sampled FPS and performed
multiple fixed simulation ticks per display frame; neither its absolute
timings nor the percentage improvements establish the physical S25 target.
The experimental CPU reduction was 2–9.5%, not 50%. The retained changes also
combine the minimap player circle and heading under one SVG transform and
translate each rival with a single attribute write. Layout and marker
positions remain unchanged.

After removing the two experiments, a fresh matched pair for each scenario
(six completed races) produced these single-run confirmation results:

| Scenario | CPU mean (ms) | CPU p95 (ms) | CPU p99 (ms) | Submission p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Harbor Grid, day/clear | 2.954 → 2.903 | 5.7 → 5.2 | 15.9 → 15.0 | 1.4 → 1.3 |
| Harbor Grid, night/thunderstorm | 3.547 → 3.149 | 6.3 → 5.9 | 14.7 → 15.2 | 2.0 → 1.6 |
| Block Cafe, day/clear | 4.489 → 3.691 | 8.0 → 5.8 | 18.8 → 9.3 | 2.7 → 2.1 |

The retained candidate reduced mean sampled CPU time by 1.7%, 11.2% and
17.8% respectively in this limited host comparison. Start-to-countdown
was 318 → 607 ms, 884 → 908 ms and 388 → 341 ms; the Harbor day startup
regression warrants device testing. Frame interval p99 was 66.7 → 83.4 ms,
66.6 → 116.7 ms and 100.1 → 66.7 ms, so there is no general frame-pacing
improvement claim. Capture cold and warm runs plus sustained driving on the
S25 before accepting the 50% device target.

#### Exact-behavior road contact optimization

The shared closed-circuit road query retains its original sample order and
`Math.hypot` for every possible nearest or height-compatible candidate. It
only excludes samples whose axis distance is beyond both the current nearest
distance and road-contact radius, with floating-point rounding slack. Open
stage scan order, crossing arms, elevations, ties and recovery rules are
unchanged. This is a verifier-relevant hot path, not client presentation.

The existing behavior-preserving AI matrix (168 runs, seeds 1 and 4331)
matched all recorded outputs. The direct differential also matched complete
race state across 21,678 ticks from 11 supplied track/race files, including
the four recorded Block Cafe input traces. The isolated contact workload
used 3,010 sampled poses and nine alternating pairs (9,030 queries/batch):
median process CPU was 479.760 → 328.312 ms (31.6% lower). Synthetic
off-road/elevation samples gave 149.390 → 112.563 ms (24.7% lower). These
measure contact queries only and do not establish a whole-race improvement.

The verifier artifact digest changes automatically as required; existing
Cup versions remain pinned under the usual retention policy. With the official
builder working directory (`apps/api`), baseline artifact SHA-256 was
`27264f38b2e329e58eafc9b682a2297348e239ff764076703d40bfdc316b5e44`;
the road-query-only checkpoint and final renderer-integrated artifact were
both `345ae682b0f8332535fa4b935ed4c0ae8bef53cb38cb1a4f9b8a685f038fcdde`
and compared byte-for-byte equal. Renderer-only changes do not alter the
packaged verifier. Keep the original and candidate verification builds
separate and use the existing
behavior-preserving acceptance gate:

```sh
npm run qa:optimize -- --baseline-only --no-telemetry --workers 2 --trials 1 --seeds 1,4331 --out /tmp/race-contact-before --behavior-preserving
# Repeat from the candidate checkout, using --out /tmp/race-contact-after.
node qa/optimization/comparePhysics.mjs /tmp/race-contact-before/summary.json /tmp/race-contact-after/summary.json --behavior-preserving
```

Client-only rendering remains outside this shared road-query implementation.
The existing headless verifier skips regular per-tick presentation; separating
camera hints from the shared tick and recovery orchestration would require
a dedicated parity-preserving architecture change, not an incidental
optimization to this road query.

#### Camera-exact vector and vehicle visibility

Use the same rotated-camera intersection for rectangular static marking and
turn-sign bounds, retaining the original graphics commands, stroke padding
and paint order. Smaller bounded groups reduce irrelevant vector commands.
The atlas-backed toy curb art and its vector fallback keep their original
padded visibility and group size; tight culling of those baked sprites did
not preserve the artwork in visual tests. All 22 controlled framebuffer
comparisons, 11 each on Harbor Grid and Block Cafe, were then pixel-identical.
The initial Harbor isolated static-mark/sign workload dropped 0.0986 →
0.0726 ms (26.3%); this is a small layer-specific measurement.

Cull nonplayer stock vehicle bodies only when the full bitmap and vector
fallback stroke/brake-lens envelope lies outside the already padded camera
bounds. Each AI shadow is independently tested using the actual projected
feathered quad, rather than being hidden with the vehicle. Preserve the
original body/reflection depth ordinal even if a sprite is skipped; player,
ghost, Nearby, lights, occlusion, trails and race state remain unchanged.
On the four supplied pose/camera traces (interpolated three-tick pose samples
and conservative suspension bounds), estimated all-body submissions fell
23.3–47.1% and daylight shadow quads 23.8–47.6%. These are workload estimates,
not measured CPU or GPU frame time.

#### Offscreen race markings

Atlas races collect nearby vector batches when the padded road window changes.
Every display frame still tests those batches against the same rotated camera
as lamps and signs. The entire checkered line uses the corners of its painted
tiles, including any extra width on a bend. Stage start and finish strokes have
independent bounds. Baked toy curbs and their vector fallback retain the padded
window. Editor and non-atlas draws keep their original marker layer.

For a repeatable workload comparison with `fd3904174`, follow every ribbon
sample on the four official Cup circuits and Quarry Sprint in daylight at
844 × 390 and 320 × 640, zoom 1.2, with the road tangent pointing up.
Use `terrainVisibilityWindow(groundViewportBounds(view), previous)` for window
changes. With the atlas and Phaser drawing mocked, 17,566 poses and 1,479
window updates gave the following counts across both viewports.

| Work | Before | After |
| --- | ---: | ---: |
| Exact camera tests of marking batches | 1,010,916 | 128,608 |
| Start and finish fills or strokes in visible batches | 113,336 | 5,743 |

Every other marking batch had matching visibility at each pose. The exact
test count excludes the cheaper window checks. These counts measure renderer
work and cannot predict a phone’s frame rate.

Without the counters, a Node 26 replay of the visibility updates took a
median 66.45 → 32.25 ms per **70,264 poses** over nine alternating pairs.
This includes the padded batch checks and rotated camera predicate, with
window coordinates precomputed and no GPU submission. Creating the groups
for 50 course setups took 20.19 → 19.46 ms in a separate nine-pair replay
using the same mocks.

In three alternating pairs of five-second Chromium runs on Harbor Grid
(844 × 390, Medium, day/clear, Blue, Normal, grid 3/2/0/1), median submission
p95 fell from 1.6 to 1.4 ms. The median per-run CPU mean was 3.45 → 3.57 ms,
CPU p50/p95/p99 went from 3.1/5.4/7.5 to 3.2/6.0/8.9 ms and frame interval
p95/p99 from 50.0/50.1 to 50.0/66.6 ms. Median start to countdown increased
356 → 440 ms. The short runs on a shared host show mixed results. Recheck
startup and frame tails on the same device before drawing conclusions about
whole-race performance.

#### Cumulative before/after benchmark

The final combined candidate was compared directly with the original
pre-optimization build. The same software Chromium/SwiftShader harness used
two alternating matched day pairs per course and one night/thunderstorm pair
(10 completed races), fixed four-car grid, Blue, Medium, 844 × 390,
normal difficulty and the first five seconds after GO.

| Scenario | CPU mean (ms) | CPU p95 (ms) | CPU p99 (ms) | Submission p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Harbor Grid, day/clear | 3.011 → 2.600 (−13.6%) | 4.90 → 4.00 | 36.0 → 15.65 | 1.35 → 1.00 |
| Harbor Grid, night/thunderstorm | 3.675 → 3.145 (−14.4%) | 6.8 → 6.1 | 20.9 → 11.3 | 1.7 → 1.2 |
| Block Cafe, day/clear | 4.290 → 3.808 (−11.2%) | 6.25 → 5.60 | 12.5 → 16.7 | 2.65 → 2.10 |

Day results are medians of two per-run statistics; storm is a single pair.
Harbor day CPU p99 includes a 54.6 ms baseline outlier. Submission p95 fell
20.8–29.4%, but Block Cafe CPU p99 and wall frame interval p99 regressed
(50.1 → 91.7 ms interval p99; simulation p99 10.2 → 9.7 ms and submission
p99 4.8 → 3.4 ms). Harbor day interval p99 fell 91.65 → 66.65 ms; night
was unchanged at 66.7 ms. Median setup-to-countdown increased about
355 → 440 ms in Harbor day and 953 → 1145 ms in storm; Block Cafe decreased
357 → 313 ms. Do not infer physical-device FPS, an overall pacing improvement
or the 50% target from these short software-rendered runs. Keep the candidate
unmerged pending repeatable S25 measurements of update + submission, startup,
p95/p99 intervals and missed refreshes.

### Measuring 120 Hz consistency

At Medium on a Galaxy S25, capture uninterrupted driving on the same build
settings and route before and after a change. Include a cold start and rematch,
a four-car drift, and the City Harbor bridge in daylight and at night. Use
the exported frameInterval series to report sample count, p95, p99, maximum
and count above 12 ms. That last threshold flags likely missed refreshes with
room for timestamp jitter around 8.33 ms. Verify actual missed presentations
with an Android frame timeline. An average FPS value cannot establish zero misses.

RaceScene reuses the rotated ground viewport for local and Nearby rear-wheel
segments. Only segments wholly beyond an edge, including stroke padding,
skip drawing. Storage, ageing, ownership and deck selection stay independent
of the camera. The renderer regression puts 240 segments at x = 10i through
10i + 4 and checks a window from -300 to 300. This reduces line submissions
from 240 to 31 for that layout. It measures submitted geometry only.

### Vehicle shadows and lighting

RaceScene reuses one 128 × 72 feathered shadow mask and adds two 64 × 64
radial glow masks at night. This costs 36 KiB of raw RGBA by day and 68 KiB
at night, excluding driver overhead. The scene reuses images across frames
and releases them on shutdown. Four grounded cars use eight shadow quads by
day, or four shadow quads and sixteen light quads at night. This removes
per-frame ellipse and lamp path construction. Beam occlusion, bridge height
and flight projection still use the original geometry.

When upgrading Phaser, check rotated vehicles with four different body
textures in a single WebGL batch. The quad shader currently compares an
interpolated texture index to integer slots. BootScene rounds the index
before multi-texture lookup to prevent missing triangles. Check portrait
and landscape, including braking and a rematch. Repeat with Canvas to
verify the shared masks independently of the WebGL shader.
