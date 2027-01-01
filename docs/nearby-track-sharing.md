# Nearby track sharing and persistent race rooms

## Track sharing (Android Nearby Connections)

From Track Library or the Editor menu choose **SHARE → NEARBY**. Choose **EXPORT** instead to open the system file share flow (with a download fallback). Both use the same signed file serializer and include the selected saved ghost when available. New exports use the `.trackforge` extension and a Track Forge MIME type; Android also recognizes older `.trackforge.json` exports. Opening either from a file manager launches Track Forge and imports it through the existing strict file importer. It is added as a new read-only library entry and never replaces an existing track. Opening a file while editing adds it to the library without leaving the editor or replacing its draft. Android drains queued file opens after the welcome/name setup completes and waits for each library write before reading the next item, so rapid opens do not race the controller's busy state. Unreadable, oversized, or invalidly encoded files are reported while later queued files remain eligible; queue overflow reports that files must be reopened. Sending back a completed ghost challenge offers the same choices. This advertises `Track ####`, distinct from the existing `Room ####` race rooms. On a second device open **Create → Receive Nearby**, select the advertised sender and approve the incoming track.

- Drift files use the same share and receive actions, including the timer, route and circuit laps. Play a saved course in Solo or choose it under **Host Race → Drift** for [live multiplayer](lan-multiplayer.md#live-drift).
- This uses the **existing** Nearby transport, compressed track chunker and strict shared-track importer. No Internet service, new Android permissions or second transfer protocol is necessary.
- Guest devices initiate a share-ready handshake before the sender begins streaming. The sender compresses the track only once and can serve up to three connected guests.
- The receiver previews the track's name and must explicitly choose **SAVE TRACK** or **DECLINE**. Saving calls `TrackLibraryService.importShared`, which creates a new local ID/name and never overwrites a track, high score or ghost.
- The sender only reports confirmed saves, with acknowledgement counts deduplicated by peer. Track bytes are bounded by existing transfer limits and malformed imports are rejected before storage.
- **LEAVE/BACK** ends the sharing session; the host disconnects all peers.

## Read-only originals and signed files

File imports and saved Nearby shares are read-only library entries, including
older unsigned shares. They can be raced or opened to inspect the course.
**Save As** creates an editable track with a new ID and its own race records.

New Nearby shares and exported files carry a version 2 envelope signed with
the sending installation's ECDSA P-256 key. The private key is non-exportable
and stored on that installation. Track Forge verifies the signed content
before normalizing or saving it. A verified original is retained so forwarding
it preserves its signature. A Save As copy gets its own signature when shared.
Version 1 files still import without signature verification. Older app builds
need an update to import new signed shares.

The file includes its public key. Verification detects changes against that
key. To establish the sender's identity independently, recipients need a
trusted copy of the sender's public key. An entirely replaced file or a legacy
file can still be supplied by a different sender. The race staging transfer
continues to send geometry independently of the library sharing flow.

## Hosting a Nearby race

From **Multiplayer**, choose **HOST RACE** (the primary action), then select a race-ready saved or official circuit. Track selection opens the Nearby room directly: it must not enter the single-player race setup or start a solo session. Closing the picker returns to Nearby without advertising a room. **PREPARE RACE** in the host lobby is disabled until at least one guest has connected; only the Nearby session may start the multiplayer race. The chosen circuit's lighting and the saved lap preference apply, with a single run for point-to-point courses. The normal **RACE** flow remains single-player.

## Nearby rematches

The host and guests remain connected after a race; the results screen stays open. Once all racers finish or leave:

1. The host opens setup with **Next race** or **Select track**. Both routes show the full host settings before the ready lobby. Back returns to results without disconnecting. Cups follow their scheduled tracks.
2. The host sets laps (1–10 on circuits), day or night, and clear weather, thunderstorm or snowstorm. **Host car & paint** temporarily matches the host's vehicle and paint. **Free choice** restores individual car selection. Neither changes the garage.
3. **Prepare race** or **Next Cup race** opens the ready lobby for everyone. All devices must support Nearby race protocol 8. The preparation message carries the weather and optional locked car. The lineup supplies the paint.
4. Leaving from the race menu or results requires confirmation. Staying returns to the previous screen. Leaving as host closes the room for everyone.

Every new race run (including **RACE AGAIN** on the same track with unchanged lighting) must recreate the Phaser race scene. The scene's create hook reports readiness again, allowing the host to begin the [acknowledged start handshake](lan-multiplayer.md#shared-race-clock-synchronized-start-and-live-ranking-wire-v8) once all rematch participants are armed. Countdown/pose snapshot updates within a run must not recreate the scene.

The first round uses the existing room lock; rematches reuse established peer connections without locking a second time. Each round increments a bounded, validated identifier carried on control messages. Previous-round finishes/ready messages are rejected while preparing or racing again. Existing untagged controls are treated as round zero for compatibility with the first round.

## Behavior and testing boundaries

The local race engine and ghost/score storage are unchanged. The sharing mode permits unready draft tracks, whereas rematch track selection requires race-ready validation. The UI and session use explicit phase guards and retain the current player identity, peers and car configuration.

Verification should include two Android devices (advertise/discover, permissions, save picker/storage errors, host and guest Leave), with targeted component tests and in-memory Nearby integration tests before browser smoke checks. The rematch epoch packet extension and lobby version check are documented below; track sharing remains unaffected.

## Nearby race position and results (optional telemetry)

Race standings for active cars use the same checkpoint-aware path-progress calculation as the local single-player race. An **optional 8-byte progress packet** (type 4, slot/sequence/float32 progress) is sent at most every 150 ms alongside the unchanged 19-byte pose stream. The host relays valid guest samples, rejecting stale sequence numbers and unauthorized slots. Progress packets are scoped to the current round and cleared on rematch/leave.

Older clients simply ignore progress packets: they continue displaying remote cars, but the HUD falls back to **LIVE** instead of fabricating a position. New clients also fall back if an active peer's sample becomes stale (more than 1.5 seconds). These samples affect only UI ranks and overtake feedback: local physics, checkpoint validation and the existing finish-time order remain authoritative. Multiplayer has no solo time-medal or score category.

The podium only settles once every participant has a finish, DNF or departure state. This avoids announcing a premature victory while someone else is still racing.

## Congestion policy and checkpoint correctness (2026-11-22)

Nearby pose packets remain **19 bytes per car** (type 1), including recovery and sequence fields. The host sends **one compact binary batch** (type 3) to all eligible connected guests per cadence tick, not one app-level send per player; optional standings telemetry remains **8 bytes every 150 ms at most** (type 4). This section describes the 2026-11-22 congestion fix. The later rematch epoch extension below adds a lobby version check without changing packet lengths or the saved track format.

- Google Nearby's `sendPayload(List<String>, Payload)` is designed for multiple endpoints per call. The Android transport retains one multicast operation and applies **per-endpoint backpressure internally**. Each destination can have at most one outstanding pose and one outstanding progress packet. When one radio is congested, that endpoint skips obsolete snapshots until it acknowledges or times out, while all eligible healthy endpoints receive the **same freshly encoded batch** in a single native send.
- The native BYTES enqueue result indicates *acceptance into the Nearby transport*, not delivery. This now releases the app-side cadence gate promptly for optional pose/progress packets; per-endpoint transfer results separately control native congestion. **Control and track packets still require successful delivery to all recipients**. Native diagnostics track skipped transient samples, failed transfers and timeouts.
- Transient sends have a bounded 600 ms transfer window. A disconnected requested target returns an explicit failure for control/track sends; transient radio stalls only skip disposable samples. The transport clears pending windows on disconnect or stop.
- A remote car holds its last bounded pose for at most 2 seconds without fresh packets (prediction remains capped at 120 ms and 75 world units). Beyond that the ghost disappears rather than pretending a disconnected car is still live. Leave/finish events remove it immediately.
- The **local fixed 60 Hz deterministic simulation alone** decides checkpoint validity. Nearby progress is HUD telemetry only and cannot grant or deny a gate. A nearest-sample jump may start a missed-gate countdown only after the chassis is physically beyond the checkpoint plane (with the open-stage finish bypass handled by its existing physical-plane test).

**Lightweight race diagnostics:** The existing download action exports schema version 2 with UTC timestamps, the circuit ID/name/revision, route, lighting, lap and round, plus all known racer slots (0–3), display names, car colors, topper icons/colors, finish/leave status and which device is local. Slot IDs are race-scoped, allowing the host and guest exports to be compared without exposing raw Android Nearby endpoint IDs, pairing codes or room codes. An export after leaving or failing preserves the last race snapshot. A new round starts fresh per-player counters.

Pose and progress reports track per-slot accepted/stale updates, sequence gaps (which may reflect intentional congestion skipping, **not proof of radio loss**), mean/max receive gaps, bounded histogram-derived p95 gap upper bounds, >250/>500/>2000 ms stalls and current silence. The native report still includes global transient send/drop/timeout counters and device/radio status. Metrics use a fixed nine-bin histogram and four slots per stream, update only on received packets, and do not retain raw packets or run work each animation frame. The detailed report is assembled only when the user requests a download; no settings toggle is required. In-progress stalls are inferred from time since the last received sample at export, so diagnosing a completed race is more reliable with both host and guest reports before leaving.

**Failure model:** Even multicast cannot guarantee smooth delivery under persistent wireless interference. Congestion lowers the affected peer's actual receive rate without blocking healthy players or allowing an unbounded queue. Late/stale packets are rejected by existing modulo-16-bit sequences. Optional rank telemetry may become unknown/LIVE instead of making up a standing.

**Verification:** Component tests cover one app-level host broadcast and 19-byte wire compatibility. Native JVM tests cover independent per-endpoint pose/progress backpressure, expiration and disconnect. Domain tests cover checkpoint progress-index jumps and genuine bypasses. Physical testing still requires at least two Android phones: p50/p95/p99 receive intervals, losses, device load, 2-4 player races (including a congested third peer), scene rematches, diagonal checkpoints, overpasses and disconnect. No claim of measured wireless improvement until real-device traces are collected. Rollback is this single PR; no data migration.

## Rematch packet epochs and APK compatibility (wire protocol v2)

A delayed pose/progress packet from the previous race can otherwise poison a
fresh rematch after sequence counters reset. A **five-bit round epoch** now
occupies previously unused header bits in each **19-byte pose / 8-byte progress**
packet; host batches reject mixed epochs. The existing reliable control round
identifier still uses 16 bits. Wire epochs repeat after 32 rounds, so they are
not cryptographic replay protection or an indefinite sequence identifier.

This changes the meaning of reserved packet header bits: **old and new APKs
must not participate in the same race**. Reliable `prepare` (host) and `ready`
(guest) controls advertise `protocolVersion: 2`. Missing or mismatched versions
are decoded, then **rejected before staging or starting a race**, displaying
“Multiplayer version mismatch. Update Track Forge on every device.” on the
client that detects the mismatch. An older APK cannot be made to display this
new message; it will observe a disconnection, while the updated peer shows the
update instruction. This fail-closed check also applies to the first race, not
just rematches. Track-sharing control messages are unchanged.

The tests cover a legacy host sending an unversioned `prepare`, a legacy guest
replying with an unversioned `ready`, invalid version values, and stale/mixed
round packets. Release validation must also include 2–4 actual Android devices:
rematch, connection loss, and one outdated APK (confirm no race starts and the
updated peer sees the message). Unit/CI checks do not establish radio quality.


## Eight-player radio pacing (wire protocol v3, 2026-11-22)

- Nearby race hosts support **one host and seven guests** using the existing P2P_STAR topology. Solo races retain four simulated cars. Multiplayer start pads expand to eight; all eight cars are synchronized as remote ghosts, rather than running eight physics simulations per device.
- Every phone produces at most **30 position updates/s**. A host broadcasts one binary batch of up to eight 19-byte positions (maximum 153 bytes) to the eligible guests, not separate per-car messages. Its maximum position-payload fanout at 30 Hz to seven peers is about 32.1 KB/s before wireless framing overhead.
- Android maintains independent per-endpoint sending windows and a **30 → 15 → 8 → 4 → 2 → 1 Hz** ladder. Delivery timeouts/failures downshift only the affected endpoint; clean acknowledged delivery gradually restores the rate. Progress updates are also paced so they do not overwhelm a downshifted peer. Other peers continue receiving the highest rate their links can sustain.
- The sender does not queue outdated poses behind stuck packets. At low rates, interpolation remains strictly bounded; the game cannot guarantee perfectly smooth animation on a 1 Hz link.
- Eight player slots require three slot bits. Pose headers now use three slot bits, one structure bit and four round bits; progress headers use three slot bits and four round bits. **Payload lengths remain 19 and 8 bytes**, but headers are **not binary compatible** with v2, so the mandatory lobby handshake is bumped to **v3**. All phones must update before racing together.
- The four-player Cup scoring table is preserved; Cups of 5–8 players use a descending eight-place table.

### Validation gate
Component tests: eight-slot wire encoding and rejection, eight unique starting pads, eight-person preparation/countdown/host batch, repeat rounds and malformed input. Native JVM tests: independent slow/healthy peer rates, recovery, progress pacing, disconnect. CI must run JS verify and Android compile/JUnit. **Real 2/4/8-device radio trials are still required** to establish 30/15 Hz stability, CPU/frame timing and actual delivery percentiles; unit tests do not prove radio quality. Roll back the networking PR as a unit if the v3 rollout causes problems.

## Host-selected Day/Night lighting

After selecting a normal race track or a Nearby Cup, the host can choose **DAY** or **NIGHT** from the hosting lobby. All connected players receive the chosen lighting in the existing reliable race preparation message. The chosen override applies to subsequent Cup tracks and new race track selections in the same room; it does not edit the saved track. When no choice is made, each track uses its stored lighting. Track sharing has no lighting selector. The selection remains host-authoritative to avoid players racing in inconsistent visibility conditions.

### Durable local saves

Incoming track copies are acknowledged only after the IndexedDB transaction commits. On failure, the share remains available for retry and the diagnostic report records `save_shared_track` with the bounded storage error code. The exported report also includes browser storage usage and quota estimates when available. See [Track library storage](track-library-storage.md).

## Equipped car paint

Ready messages optionally include the equipped body paint for the selected car, separate from the rooftop icon/color. The host sends a validated optional paint array aligned with occupied lineup slots. Protocol 6 remains compatible: legacy messages omit these fields and remote cars use factory paint. Updated guests preserve their own local paint even with a legacy host. Each round resolves the selected car's current equipped paint; unknown paint names and invalid slot arrays are rejected. Scene boot registers one texture per distinct required model/paint, including two peers using the same model with different paints; frames only select prebuilt textures. Cosmetic data is not included in pose packets, physics, or stored ghost records. Nearby diagnostics expose the body paint separately from topper color. Both host and guest require the updated build for full end-to-end paint visibility.

### Completed round diagnostics retention

Within a room, exports retain the five most recent actual races in `completedRounds`, frozen before track selection, rematch or teardown. Lobby exports use the latest archived race and its matching counters/clock, rather than the next track's empty state. Native counters remain session-wide and live; do not treat them as per-round counts. Each archive retains the bounded position trace and sampled frame timings (up to 2,400 rows, with `sampleStride` identifying systematic sampling; full active exports remain unsampled). History is in memory and resets when a new room begins; it does not write player information to disk automatically. No wire changes. Test six rematches, selecting another track, lobby export, and teardown.
