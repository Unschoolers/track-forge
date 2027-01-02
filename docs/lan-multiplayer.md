# Cross-platform LAN nearby multiplayer

## Players and transport

- Windows + Android, Windows + Windows, and Android + Android over the **same Wi-Fi / LAN**.
- No cloud server or account. The host opens TCP port 47832; room discovery uses UDP broadcast/response on port 47831. Both adapters send bounded newline-delimited JSON frames with a byte payload in Base64.
- Host/scan/pairing/connected/packet/disconnected/lock/stop mirror the existing `NearbyTransport` port. The authoritative `NearbyRace`, checkpoint/progress packets, transfer validation, replay and race state machines are unchanged.
- Android users choose **LOCAL WI-FI** to join a Windows PC; the original **ANDROID NEARBY** remains the default for Bluetooth/Wi-Fi Direct. Windows offers only LAN. Switch modes only before joining/hosting, never mid-race.
- The LAN wire protocol is `TF_LAN_1`; neither discovery nor TCP frames contain trusted track data. Bound packets to 16003 decoded bytes and frames to 24000 bytes, and validate on the existing track/race application boundary.
- Advertisements contain room name only (`Room ####` or `Track ####`). Discovery replies carry the host IP and fixed TCP port. Android acquires a scoped Wi-Fi `MulticastLock` while hosting to receive broadcast discovery requests, releasing it on exit.
- **JOIN BY IP** is available in the LAN scanner on Windows and Android: enter the host device’s private IPv4 address (displayed in the host room, when detectable) to establish direct TCP without discovery packets. It works even if Wi-Fi broadcast is filtered, but not if TCP 47832 is blocked or the router isolates devices.
- If no rooms appear: confirm **LOCAL WI-FI** on Android (not ANDROID NEARBY); check host IP/subnet, and Windows Defender Firewall *Private network* permission for the current `TrackForge.exe`. Hosting uses incoming UDP 47831 for discovery and incoming TCP 47832 for racing; do not port-forward these to the internet. Some routers isolate wireless clients on guest networks.
- TCP uses `TCP_NODELAY` for small pose packets. This initial implementation favors reliable ordering and can still exhibit head-of-line stalls on congested Wi-Fi. Follow up with measured packet/latency/loss traces before considering best-effort UDP poses. No transport claims determinism in live radio conditions.

## Behavior and lifecycle

The host accepts up to seven guests. A two-sided pairing handshake must complete before data traffic. Local acceptance is marked after the ACK is written under the outbound TCP write lock (both Android and Windows). The reader synchronizes with an in-flight acceptance before interpreting early data. Windows explicitly puts each accepted TCP socket in blocking mode, independent of the nonblocking listener. Both native diagnostic reports preserve a bounded, 64-entry handshake trace of frame directions, acceptance, and sanitized disconnect reasons across stop; a new host/scan clears it. No payload, endpoint ID or room name is added to that trace. A host acceptance skipped or failed because its peer disappeared is recorded as such, not as success. A guest leaving during host auto-accept is recorded as a per-peer drop, never a fatal room failure; actual rejection, malformed frames, disconnects and race exit close the affected socket. `lock` stops admitting peers once a race starts, while established connections survive cup rounds and rematches. Android plugin registration is additive; Android Nearby is untouched. Android currently targets SDK 36, so Android 17's new local-network runtime permission is not required for this release. **When raising targetSdk to 37+, explicitly add and request ACCESS_LOCAL_NETWORK** or LAN discovery/TCP will be blocked. Native LAN code must remain compatible with minSdk 24. Tauri `io.trackforge.desktop` identity and browser storage persist without migration.

Both native hosts bind all local IPv4 interfaces; their listening port is not exposed publicly by TrackForge. This transport is intended only for trusted local networks. Do **not** forward TCP port 47832 to the internet; authentication/encryption would be required for internet play.

## Remote car presentation

Both transports share a receiver-local interpolation buffer. Start at 100 ms,
then adapt between 25 and 100 ms using smoothed arrival jitter.
The playback clock slews at 0.8–1.2x instead of freezing; 24 history samples
and 100 ms small prediction corrections preserve smoothness. Timed poses contain a signed 32-bit millisecond offset from synchronized GO.
Race protocol v10 includes tire activity in each 24-byte pose. Host relays
preserve source timestamps.
Receiver maps timestamps to its local clock, rejects missing/implausibly
old/future/regressing samples, and targets 25–100 ms delay according to arrival
jitter. Prediction toward the shared present is capped at 120 ms / 75 world
units and never crosses recovery or structure transitions. Two-second expiry
is unchanged. Untimestamped poses and batches are invalid.

Per-peer presentation diagnostics include target/effective delay, clock hold,
prediction caps, correction magnitude and estimated sample age. A synchronized
sample's age includes clock-offset error, not an exact one-way latency.

Nearby race HUD, lap splits and finish use the timeline from synchronized GO.
Lap and finish timestamps interpolate the accepted crossing within its 60 Hz
physics tick and account for wall time dropped by capped catch-up or a frame
clock reset after device suspension. Local physics and offline timing retain
their existing rules. Clock offset error and the
within-tick motion estimate limit accuracy. Diagnostics retain simulation
elapsed and the monotonic time of the frame that detected the finish for
comparison. During racing, guests repeat five probes every 15 seconds;
record the latest offset drift and minimum RTT plus audit timeout counts. Audit
failure does not end a race, and an audit never moves the fixed GO epoch.
Asymmetric transit can appear as drift; do not silently adjust physics or claim
exact simultaneous views.

## Shared race clock, synchronized start and live ranking (wire v8)

Up to five sequential monotonic clock probes run after each guest scene becomes
ready. A probe without a valid reply expires after one second and the guest
advances to the next ID. Three valid replies are required. Use the lowest
round-trip sample to estimate host-minus-guest clock offset;
schedule GO from the host's absolute monotonic timestamp. Asymmetric latency
still introduces uncertainty. Insufficient replies end staging with a clock
synchronization error.

After every scene is armed, the host sends a round-scoped start proposal
with a 10-second acknowledgement deadline. Only after all guests acknowledge
does the host choose a fresh GO four seconds ahead and send it to each guest.
Each guest converts the epoch to its local monotonic clock and confirms that
same host timestamp. The host schedules its countdown after all confirmations
arrive with at least one second left before GO. A late commit, a missed deadline
or a delivery failure closes the room. A peer disconnect during the countdown
cancels the start. Every rematch repeats the handshake with its own round.

Application acknowledgements confirm that clients processed the messages,
including on LAN where a completed socket write does not establish application
receipt. Android Nearby and LAN require matching race protocol versions.
The existing Prepare and Ready checks reject older clients before staging.
The current race and track-sharing wire details are listed below.

The host alone orders the field from its local progress and accepted guest
progress (150 ms stream). Guests display the host's sequenced complete order;
unknown/expired orders show LIVE. Reliable rank updates are bounded to one
in-flight send, at most one pending replacement, a 100 ms change cadence and
500 ms heartbeat. Existing progress relays remain for diagnostics. Finish and disconnect status participate in
the same order. The host's view can precede a guest's receipt by transit time;
this is not a claim of instantaneous agreement. Local physics remain local.

For each peer, the host sends a racer's finish before announcing that racer's
departure. If the finish cannot be delivered after retries, the room requires
reconnection instead of awarding a different winner. A guest who has already
finished can settle the round when the host disconnects during the race.

## Validation

CI: JavaScript transport-selection/component regression tests, TypeScript/lint, Android native unit/compile, Windows Rust release compile and executable upload. A manual end-to-end acceptance matrix is needed to confirm radio discovery, firewall prompts and real race feel:

1. Windows host → Android join, and Android host → Windows join, on the same Wi-Fi. Verify automatic discovery, then deliberately block UDP broadcasts and use JOIN BY IP to connect via TCP 47832. Check missing host address guidance and invalid/public IP rejection.
2. Race and rematch with accurate checkpoint progress and visible rival cars; export network diagnostics from both.
3. Share a track PC → Android and Android → PC. Test a multi-track nearby cup and three-player room.
4. Disconnect Wi-Fi during lobby, the countdown and the race; ensure clean peer teardown and responsive Back. Reopen a room immediately without lingering port binding. Verify the Android Wi-Fi discovery lock is released after closing the host.
5. Android **ANDROID NEARBY** mode must still race with a second Android device without shared Wi-Fi.
6. Restart/replace the EXE; saves and profiles survive. Verify layout fills a widescreen desktop and keyboard input works.

The LAN transport is local-only; it is *not* an internet multiplayer server. Rollback removes the native LAN adapters and connection selector while preserving the prior Android Nearby plugin and desktop offline game.

## Android Nearby pose pacing

The application owns the healthy 30 Hz pose cadence using monotonic deadlines,
keeping one admission in flight, spacing fresh samples by at least half a period,
and skipping missed slots without catch-up bursts. The Google Nearby bridge
must not repeat that rate gate: arrival times can shift across the JS/native
boundary. Keep the one-outstanding-payload window per peer and stream, and
native adaptive rate limits for degraded peers (15 Hz down to 1 Hz). Only pose
failures or congested pose deliveries lower the movement rate. Ranking and Drift
score updates keep their existing pacing and cannot change movement recovery.
Each step back up requires at least one second and consecutive pose deliveries
within 160 ms (three at 1–4 Hz, eight at 8–15 Hz). A late delivery breaks the
streak. Reliable control messages are unchanged. Compare accepted pose rate,
sequence gaps and native congestion counters in matched host/guest captures.

## Post-race reactions

Nearby and LAN share the existing reliable control channel for the six preset race reactions. Any racer with a recorded terminal result can send one every two seconds until the round changes. The host verifies the sender's assigned slot, round, finished state, sequence and cooldown, then broadcasts to every connected peer; guests trust only host relays. Unknown reaction IDs, stale rounds and replayed sequences are rejected. Guest sending waits until the existing finish delivery succeeds, so a reaction cannot overtake the finish. Reactions admit at most one native send per connected peer at a time, with at most one newest pending event per sender (eight per peer). Healthy peers drain independently; obsolete round or room events are discarded. Native failures are diagnosed without blocking rematches or altering standings. Each client coalesces pending display events to the newest per sender.

Nearby results keep the track, outcome, finish time, room status and Liquid Glass reaction picker visible over the static menu artwork. The newest reaction briefly appears above the picker. Open Standings to see the live ranked player tiles, Cup points and diagnostics. Hosts and guests share the same ranked tiles, with one active reaction animation and at most one pending reaction per player. The tiles use two columns on phones and up to four on wider screens. Effects last three seconds, respect reduced motion, and are disposed when leaving results or starting another round. The picker uses static sprite previews and touch targets of at least 44px.

## Live Drift

Choose **Host race → Drift**, pick a saved course or a practice layout, then prepare the room as usual. Android Nearby and local Wi-Fi share the lobby, Ready checks, synchronized start, personal Drift tuning, cosmetics, reactions and rematches. The course sets laps and time. Bank the most points and finish before zero. Equal scores go to the earlier finish, then the lower room slot. Leaving without finishing or timing out earns no place. A host can switch between Race and Drift with **Select track**. Nearby Cups keep their existing Race lineup.

The host shuffles the starting slots once. Drift places them in pairs from the
middle of the first gate outward, using the direction of travel. All eight pads
are level with the start line. Manual recovery still uses the last accepted
gate's center. Solo and Cup starts stay centered.

The session runs the same Drift trial as Solo. Each device simulates one driver. Rivals are interpolated poses and never enter the local collision or scoring simulation. The HUD uses the shared GO clock even after a slow frame. The host ranks banked points on the existing eight-byte progress stream and accepts the final score and time together through reliable result delivery. These are casual peer results. They do not write Solo records, mastery, quests or verified Cup results.

Drift rounds negotiate control version 12 in prepare and ready. Race remains on version 11. The receiver checks that the version and lap count match the transferred course. Older clients reject the new round before staging. Pose size, cadence, transport, physics, replays and stored formats are unchanged. Rollback is a client revert, with no migration.

For device QA, compare eight players on Medium at 120 Hz in a Race and on Parking loop. Check frame pacing at a crowded start and during slides, a late finish, a timeout, then a Race rematch. Check Android Nearby and Android/Windows LAN separately.

## Garage in multiplayer

The Multiplayer menu and an unready lobby open the shared Garage. **Tune**
starts on the proposed event’s discipline. **Appearance** opens the paint
panel for the lobby car. Returning keeps the room connected. Cancel Ready
and wait for the host to confirm before changing either setup.

Ready commits equipment for the current car. When the host matches cars and
paint, everyone drives that car with the host’s paint. Each device applies
its own saved build for the final car when the round stages. Race uses five
Race stats and Drift uses four Drift stats. A rematch reads the new event
and car again. Nearby Cups always use stock performance and offer Appearance
only. The picker shows the same saved or stock values the driver will use.

Tuning stays local. The existing peer protocol carries poses and results,
so an older compatible client continues to drive stock. No tuning data crosses
the network or enters the per-frame synchronization path.

## Shop appearance and cosmetic activity (race protocol v11)

Reliable lobby controls carry per-slot finish and effect colors alongside existing
body paint, skin and identity fields. The control byte ceiling is 4 KiB so eight
full Studio skin IDs and display names fit. Cosmetics carry no balances, grants
or control data. Older race versions require an update to join.

V11 adds the optional Light trails color to the reliable appearance controls;
the 24-byte pose and activity bits remain unchanged. V10 appended one activity byte to the previously 23-byte pose. Two independent bits
advertise asphalt tire streaks and asphalt tire smoke during braking or sliding. Unknown bits and
older pose sizes are rejected. The receiver associates activity with the accepted
source sample and its recovery counter. Activity expires after 250 ms even while
the vehicle remains visible through a short radio gap. Packet cadence, the shared
race clock, eight-byte progress packets and replay formats are unchanged.

Android Nearby still classifies pose and progress packets by their type byte.
Android and Windows LAN still carry opaque bounded payloads on `TF_LAN_1`.
One eight-player pose batch is 193 bytes. Both bridges retain their existing
16,003-byte payload ceiling, which also accommodates the unchanged track exchange.
