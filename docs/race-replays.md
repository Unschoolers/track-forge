# Advanced race replay export (v1, with precise driver input trace)

## User journey

During a local race, open Pause → **EXPORT DIAGNOSTICS** to save the current replay and performance data. The race stays paused, no result or score is created, and the same recording continues after Resume. Nearby's in-race menu offers **DOWNLOAD DIAGNOSTICS** through its separate network exporter; the shared race keeps running.

After a **single-player** race, hold the results status (e.g. **BEST GHOST SAVED** or **RACE DATA READY**) for 800 ms to reveal **EXPORT RACE FILE**. Normal taps and scroll gestures do nothing. Desktop users can right-click the status; keyboard users can focus it and press Enter or Space. Feedback respects the existing haptics preference.

The file is saved through the existing web/Android JSON export adapter as `trackforge-race-<track>-<timestamp>.json`. It includes the exact authored track and the current race setup, all vehicles and AI data, gameplay events and standings/splits. Unlike the best ghost, **this is the latest race** and remains available even when the race did not beat the record. Restart/leave invalidates it. Nearby multiplayer uses its separate diagnostics exporter.

The export also contains `performance.timings.frames`, sampled once per rendered
race frame. Each row contains the simulation tick, frame interval, race update,
simulation and CPU render submission times in milliseconds. Recording pauses
while the race is paused, and is capped at 36,000 samples; `droppedFrames`
reports any additional frames. The export also includes the browser user agent, pixel ratio and viewport size. GPU completion and garbage collection are not
measured directly. A long frame interval with short measured CPU durations
therefore needs further profiling before attributing its cause.

## Contract

- `format: "trackforge-race-replay"`, `formatVersion: 1` distinguish it from importable track JSON. It must **not** be accepted as a track by `trackCodec`.
- `tickSeconds: 1/60`, `sampleTicks: 3` initially (20 Hz) record positions and AI state for every vehicle, with precise simulation tick and rounded timestamps.
- `frames[].vehicles` includes ID, car, player/rival flag, pose, velocity, handling state, progress, surface/structure, observed surface grip, curb contact, player brake pressure (AI pressure is not persisted), and AI lane/steer/pass phase. `frames[].input` retains the legacy sampled player control.
- `playerControls[]` captures **every 60 Hz physics tick** of the human player's steering, throttle, and brake as compact tuples `[tick, steering, throttle, braking]` (braking is `0` or `1`). Align ticks to the 20 Hz pose samples for corner-by-corner analysis; this preserves short brake presses that pose-only sampling could miss. `playerInputSampleTicks` reports the actual interval, normally `1`; exceptionally long runs compact older input history with an explicit lower cadence.
- `events[]` captures simulation events at the exact tick plus explicit manual resets. A recovery frame has `cut: true` on the affected car. Consumers must never interpolate across a cut.
- `result` is explicitly `null` for an unfinished capture (including countdown); completed exports include finish order and splits. Rivals can continue for up to 40 simulated seconds after player finish, stopping earlier when all rivals finish; reports exported during that window contain whatever has been recorded so far.
- Recording is **in memory only**; no additional browser storage writes or new track-save schema. The previous best ghost logic remains unchanged.
- Memory is bounded to at most 6,000 pose samples, 18,000 compact player-input samples and 10,000 events. Long-run pose and input histories compact independently; `sampleTicks` and `playerInputSampleTicks` report their effective cadences. `droppedEvents` reports event overflow explicitly.

## Compatibility

The existing version 1 contract is retained. New exports report `setup.handling: 'arcade'`, `wrecked: false` on vehicle frames and standings, `result.playerWrecked: false`, and `handling: 'arcade'` on categorized high scores. These compatibility fields exist only in the replay serializer, not live gameplay. Existing files remain readable without migration. Historical Simulation collision events can still be analyzed as recorded; comparisons warn about different rulesets. Unknown versions and damaged telemetry fail explicitly.

## Debugging and future playback

Replay consumers should draw recorded vehicle coordinates against the included track, not re-simulate physics (which changes between game versions). Frame data supports watching the player and opponents together and inspecting the recorded AI state. For diagnosing a faster human lap, align each `playerControls[]` tick to vehicle frames by `tick`, compare braking point, grip, lateral offset and exit speed, and verify sector events. This data is measured, not an inferred steering plan. Version 1 exports remain readable by the offline analytics tools; an interactive replay importer/viewer is a separate enhancement, not needed for export and bug reports.

## Verification

`tests/application/raceDiagnostics.test.ts` protects all-car capture and recovery/terminal boundaries. `tests/ui/raceDiagnostics.test.ts` protects hold vs tap, gesture cancellation, availability for non-record races and keyboard access. Verify typecheck/lint/build and Android export on device before merging.

Optional `performance.timings.bitmapWork` records bounded deferred texture
work samples: operation (prepare/upload), layer (0 road, 1 terrain, 2 bridge
approach, 3 bridge deck), tile key, priority, CPU durationMs, and afterFrame
(the one-based count of the preceding recorded frame; the following interval
is the one potentially affected). `droppedBitmapWork` reports overflow. The
existing five-column frame contract is unchanged. Startup prewarming is not
included in these race-streaming samples.

Expanded performance exports also include `presentationColumns` and
`presentationFrames` (one aligned row per legacy frame, null if unavailable).
They record monotonic frame/update timestamps, ground/culling, vehicle/effect
and lighting CPU durations, camera pose, visible hill/water/bridge vector batch
and primitive counts, lamp batches, and needed/visible/resident tile counts by
layer. Primitive counts are workload proxies, not draw calls or GPU timings.
`longTasks` records browser main-thread tasks over 50 ms when supported, with
monotonic start/duration timestamps; support is identified in device metadata.
The optional `motionFrames` split the legacy lighting duration into vehicle
lighting, scenery/terrain motion and weather. The `stutter` summary measures
every recorded frame, even when the replay export is downsampled. It reports
p50/p95/p99/p99.9, intervals above the 120 Hz budget and above 12 ms, and up
to 32 worst intervals with current and preceding CPU samples, bitmap work
after the preceding sample, and overlapping long tasks. Completion ranges
use the monotonic CPU clock. These observations identify suspects; browser
and GPU scheduling, GC and other work may overlap without causing the stall.
Dropped samples are still reported in the outer timing object.
Build run/attempt and renderer type/initial canvas dimensions identify the
capture. None of these measurements waits for GPU completion. This is a
passive diagnostic: no layer toggles, quality changes or forced synchronous
GPU queries. The existing frame and replay contracts remain readable.

## Internal ranked proof capture

The browser and server share one versioned replay codec and seeded random implementation in the domain layer. The internal RaceSession proof-capture entry starts a one-lap stock normal solo time trial and records each actual 60 Hz physics tick, including only accepted manual recovery edges. It uses the same tick-step contract as the verifier. Countdown, pause and rejected recovery attempts do not emit inputs. A second accepted recovery within one tick, invalid input, missing tick, unfinished race or exceeded proof budget explicitly invalidates the tape rather than compacting it. Completed tapes are copied on access and cleared by ordinary restart, stop and destroy. Existing diagnostic export and ordinary race paths are unchanged. The capture entry is not wired to UI, session issuance or submission and local results remain casual; it is not a claim of verified competition. A straight-stage integration test compares live capture with server simulation; Android/browser parity across representative tracks remains a release gate.

## Ranked transport adapter

The authenticated cloud client exposes session issuance and proof submission using the existing bearer transport, cancellation and account-generation checks. Returned tickets bind the descriptor locally to its originating account and generation; the server never receives those local fields. Session responses must match the requested track revision and stock one-lap car, with a valid seed, physics digest and 15-minute lifetime. Proofs use the shared exact codec; no elapsed time or positions are sent. Receipts must contain a valid leaderboard digest and bounded microsecond time. POST requests are never automatically retried by the transport. Explicit proof retries must reuse the same ticket and canonical controls; issuing again consumes another session. No UI or automatic submission is wired yet, and server availability is still subject to the ranked activation gate. Inbox polling and existing event types are unchanged.

## Verifier and game physics identity

The API derives the session’s `physicsVersion` from the SHA-256 digest of its packaged `race-verifier.mjs`. The native app version and the game bundle release identity are separate. The verifier digest covers the emitted module, including its bundled dependencies, so a packaging or cosmetic change can move the digest even when the simulation behaves identically.

Ranked sessions use the current verifier. Official Cups retain the [exact server-pinned verifier](weekly-cup-anti-cheat.md#official-cup-verifier-retention) for replay, including across deployments. The game receives the server’s digest in its session ticket and runs the capture with its own bundled simulation. The ticket identifies the verifier selected for the proof. Frontend and Play CI separately embed the digest generated by the existing API verifier build at the same source revision. Production and preview game bundles share that digest, while unstamped local builds report it as unavailable.

The embedded digest records build provenance. Replay authority stays with the stored session identity, proof hash serialization, and exact retained-build lookup.

## Ranked run lifecycle

The application lifecycle binds one selected signed marketplace revision to a server-issued stock one-lap session and the actual live run ID. Check the exact signed publication bytes (including a signed reply envelope when present), account and navigation fence before starting capture. Only a completed capture from that same run can enter the ready state. Submission is explicit; a transient failure permits an explicit retry with the identical ticket and controls, never automatic issuance or fabricated time. An accepted server receipt is the only verified state. Rematches, account switches and cancellation discard the transient ticket and prevent delayed responses from updating a different run. No persistent outbox or inbox event is emitted. This internal flow awaits controller/UI integration and server capability advertisement; ordinary races are unchanged.

## Ranked gameplay entry (release-gated)

The authenticated inventory response advertises rankedRacingAllowed only when the existing ranked submission gate is enabled. Discover passes the exact downloaded publication ID and revision into Race Setup; locally saved tracks without this transient context retain ordinary race behavior. The secondary Ranked time trial action explicitly selects one lap, stock normal physics and the current car; casual setup choices do not change the ranked rules. Results expose explicit submission, retry of the same proof, and server-verified time only after an accepted receipt. Leaving/restarting discards the transient proof, and ordinary rematches remain casual. No automatic proof submission, inbox events or public ranking UI in this slice. Keep the production gate off until representative device parity, moderation, retention and load checks pass.

Public ranked and owned-ghost proof endpoints return a bounded `reason` on known verification failures. The client offers explicit retries with the same ticket and controls for in-progress verification, temporary throttling, storage contention, and transient transport failures. Expired sessions, rejected or mismatched proofs, exhausted attempts, and conflicts without a recognized retry reason end the submission. The server enforces the original ticket deadline, claim lease, and attempt limit and can still return an already accepted receipt for the identical proof.

## Verified ghost hardening — proof identity

The ranked coordinator independently checks the isolated worker's proof hash against the exact canonical input tape and persisted session before committing a record. The coordinator and worker use one envelope decoder and one proof identity function. A mismatched worker reply is an internal verification failure, not a successful run or a permanent player rejection; no record is committed. Equivalent lossless run-length segmentation retains the same identity. This is a defense-in-depth integrity check, not a signature or a human-driving detector. No change to casual ghosts, activation gates, or the external proof protocol.

## Post-race sector analysis

Open **Race analysis** after a finish with a compatible ghost. The map compares the time spent between adjacent gates, including the first and last sector of each lap. A negative difference is time gained. The arrows move through sectors in race order. **Biggest loss** and **Best gain** jump across laps. The highlighted line follows the main route, so a split road shows the timed interval without inferring which branch the rival drove.

The comparison uses the opponent available when the race started, even if this finish replaces a personal best. Reconstructed crossings from replay poses are marked as estimates. Missing gates, mismatched lap counts and invalid clocks suppress the map. The calculations do not change saved splits or proof verification.

In eligible solo results, **Practice sector** places a stationary car at a safe start and stops at the selected gate. Practice times include acceleration from rest and are shown separately from flying sectors. Retry repeats the drill. **Full race** restores the original setup. The drill saves no ghost, record, progress or reward. Weekly Cup Training keeps its full lap count and uses the same analysis without shortened runs.
