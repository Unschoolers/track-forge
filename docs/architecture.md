# Architecture and invariants

This is an overview of **observed main-branch code as of 2026-11-21**, not a promise that every dependency is already perfect.

## Runtime composition

```text
index / src/boot.ts
       ↓ dynamic import
src/main.ts (composition root: dependencies, lifecycle, capabilities)
       ├── src/app/createApplication.ts (host lifetime)
       ├── src/application/ (commands, state, editor/race sessions, nearby)
       ├── src/infrastructure/ (storage, Android, sound, export, QA)
       ├── src/phaser/ (scene host, input, camera, drawing)
       └── src/ui/ (DOM controls, modal/screen composition)
                  ↓
               src/domain/ (track, terrain, race, AI, physics, validation)
```

**Intended dependency direction:** domain rules are independent of browser/Phaser/DOM/Android; application orchestrates domain behavior through narrow ports; infrastructure and UI/Phaser implement/adapt ports; `main.ts` wires them together. The former `domain/race/raceEngine.ts` → `application/ports/random.ts` inversion was resolved in PR #123: the contract now lives in `domain/race/randomSource.ts` and the production adapter in `infrastructure/random/mathRandom.ts`. The architecture regression test guards against new outward imports.

## Source ownership

| Area | Owns | Should not own |
| --- | --- | --- |
| `domain/track`, `domain/terrain` | Authoritative geometry, road/terrain surfaces, validation, codec | DOM, Phaser objects, persistence |
| `domain/editor` | Track editing commands, constraints, undo/redo state | Mouse event interpretation, rendering |
| `domain/race` | Fixed-step simulation, gate progress, recovery, AI, physics | Browser scheduling, modal state, audio playback |
| `application/` | Transitions, race/editor sessions, game orchestration, multiplayer protocol | Raw Phaser drawing and Android plugin internals |
| `infrastructure/` | Browser storage, audio, export, native nearby bridge, diagnostics | Gameplay rule decisions |
| `phaser/` | Scene lifecycle, input translation, camera, visual layers and caches | Durable track data authority or scoring rules |
| `ui/`, `styles/` | Accessible DOM controls, interaction affordances, design tokens | Authoritative physics or geometry |
| `qa/`, `tests/` | Contract tests, lane simulation, browser/device verification | Hidden production behavior or test-only shortcuts in releases |

## Application controller ownership

`AppController` owns the application snapshot, ordered command routing, transition effects and subscriptions. Feature coordinators receive narrow typed ports and request updates through that single owner; they do not maintain another application snapshot.

| Feature boundary | Owner |
| --- | --- |
| Cloud inventory, quest receipts and synchronization | `progression/cloudGameCoordinator.ts` |
| Player name reservation and creator credits | `progression/playerIdentityCoordinator.ts` |
| Native/marketplace/inbox imports and shared write gate | `library/trackLibraryTransactions.ts` |
| Track selection, mutations and sharing | `library/trackLibraryFlow.ts` |
| Lazy draft services and editor commands | `editor/editorGameCoordinator.ts` |
| Nearby lobby/race and transfer lifecycle | `multiplayer/nearbyGameCoordinator.ts` |
| Ranked eligibility and proof lifecycle | `race/rankedGameCoordinator.ts` |
| Solo race setup, lifecycle and results | `race/raceGameCoordinator.ts` |
| Garage customization and rematch | `race/garageFlow.ts` |
| Weekly Cup menu, rank and course downloads | `race/weeklyCupReader.ts` |
| Cross-feature mode and overlay returns | `appNavigation.ts` |

Preserve the public controller API and editor-exit interception before command dispatch. Use the shared transaction owner for asynchronous library writes, retaining account-epoch guards and the marketplace-close exception. Attach live subscriptions only after the snapshot and feature wiring are ready. Rotation previews intentionally publish without running the full transition pipeline. Storage, physics and protocol contracts are unchanged.

## Important flows

**Push notifications:** monitored schedule observers use the authoritative effective Cup window and published season registry, emitting stable typed events into durable notification jobs. An independent timer processes bounded delivery work via the FCM adapter; owner-configured rules and explicit device opt-in remain in Azure. See [Event-driven push notifications](push-notifications.md).

**Editor:** pointer input (`phaser/input/editorInput.ts`) → controller/editor session; editor toolbox chrome is reduced in `application/editor/editorUiReducer.ts` → `domain/editor/editorState.ts` command/history → geometry through `TrackGeometryService` → invalidation-aware render. Command rejection must remain visible; undo/redo must restore geometry and terrain correctly. Camera view should not jump after unrelated editor changes.

**Race:** controller obtains mode/lap/lighting/grid policy from `application/race/raceSetup.ts` → `application/race/raceSession.ts` (clock, 60 Hz tick scheduling, ghost lifecycle and snapshot publishing) → `domain/race/raceEngine.ts` (tick orchestration, collision ordering and typed events). The engine delegates vehicle integration to `raceVehicleStepper.ts`, gate crossing/grace to `arcadeTimingGate.ts`, and recovery destinations to `raceRecovery.ts`. Application-level `raceResultRecorder.ts` handles category-aware score writes and standings; `raceFeedback.ts` maps race events to sound/haptic decisions. Phaser renders the snapshot and the UI presents outcomes. All modules share the same geometry authority and preserve the fixed 1/60 s physics step regardless of draw or QA speed. Nearby countdowns use a synchronized injectable monotonic clock, separate from wall time; the live Nearby HUD and finish duration follow that clock while physics stays fixed-step.

**Track import/save:** untrusted JSON → `domain/track/trackCodec.ts` normalization → validation → `infrastructure/storage/*Repository.ts` → application. The codec handles legacy track representations; do not bypass it with direct casts of incoming JSON. Exports must remain importable. The track library is hydrated from IndexedDB at startup; per-track write transactions must commit before application success or a Nearby acknowledgement. See [Track library storage](track-library-storage.md).

**Nearby race:** `application/multiplayer/nearbyRace.ts` owns lobby, staging and peer lifecycle; `nearbyCountdown.ts` owns the acknowledged start handshake and deadlines; `nearbyLobby.ts` owns round-scoped consent, `nearbyRosterDelivery.ts` owns bounded per-peer roster delivery, `nearbyRaceDiagnostics.ts` owns bounded diagnostic history, race observation traces and export snapshots; `nearbyPoseSync.ts` owns adaptive 30–60 Hz pose transmission, host relay, interpolation, and teardown of late sends; `controlProtocol.ts` validates bounded reliable JSON messages and spawn assignments; `raceWire.ts` encodes binary pose packets (23 bytes per pose with a mandatory race-relative timestamp) and `trackTransfer.ts` bounds/chunks gzip track payloads; `infrastructure/multiplayer/androidNearby.ts` adapts Google Nearby native events. `infrastructure/multiplayer/lanNearby.ts` and `selectNearbyConnection.ts` adapt the Tauri/Android LAN TCP+UDP transport; `NearbyRace` and wire packets remain transport-independent. See [LAN multiplayer](lan-multiplayer.md). Cosmetics are validated separately in `playerIdentity.ts`, not sent on each pose. Any wire change needs compatibility, malformed-packet, out-of-order, disconnect and size-limit tests.

**Startup/Android:** `boot.ts` loads `main.ts` lazily; native Android integrates Capacitor and plugins. Android signing/version identity is a deployment contract; see the repository README and workflow before touching it.

**Audio:** Phaser's Web Audio manager owns the shared AudioContext and master output. The player engine, nearest rival and [sampled effects](sound-design/README.md) share the effects gain. Each audible car uses its own sample and audio-only gearbox. Engine loops start on fresh feedback after decode and release on silence. Menu samples load after unlock and driving samples at race start. The adapter can use synthesized feedback while samples load. Never replay a missed event after decoding. Contact loops follow the local car, stop in flight and reset on pause or exit. The soundtrack player briefly lowers its gain for selected cues without changing saved volume. It only decodes requested songs and plays them through Phaser sound instances. The soundtrack controller retains at most two decoded songs during a crossfade and saves the outgoing playhead before releasing its cache entry. Do not use HTML media elements for music: they may take Android audio focus from other apps. Music and effects retain independent volume controls. Real-device Spotify coexistence must be checked on Android; browser tests alone cannot prove OS audio focus behavior.

## Shared invariants to protect

- **One ruleset:** all races use the same Arcade physics, AI, collisions (none) and recovery. Auto-accelerate and manual pedals are local input preferences, not race categories. Existing Arcade scores, ghost replays and last-race setup migrate to the single-ruleset storage formats; track storage is unchanged. Explicit Simulation records are excluded from the new race categories.
- **One geometric truth:** road/terrain height, structures, crossings, checkpoint locations and nearest-path context must agree between editor, AI, physics and rendering. Prefer the existing `TrackGeometryService`, `roadSurface` and terrain authorities.
- **No track-specific gameplay exceptions:** AI, physics, progress and difficulty must derive decisions from shared geometry, road/terrain surfaces, vehicle properties and race settings. Never recognize a particular circuit by name, ID, export hash or hand-authored segment index to apply different steering, speed, grip, checkpoints or racing-line rules. Named tracks are allowed as **test fixtures**, never production behavior switches. If a layout exposes a weakness, fix the generic rule and protect it with seeded regressions.
- **Determinism:** fixed input/tick/randomness should yield reproducible simulation and comparable AI results. Inject clock and random source at appropriate boundaries.
- **Untrusted boundaries:** storage, track import, network packets and native events are untrusted. Normalize/validate early; bound size and coordinate work before expensive geometry.
- **Lifecycle:** leaving or restarting a race tears down active controls, subscriptions and continuous sound. No stale scene subscriptions, orphaned pointer contacts or background races.
- **Editor responsiveness:** redraw/invalidate only changed layers; avoid rebuilding geometry and terrain during pointer movement if inputs are unchanged.
- **Night presentation:** preview and race reuse the same cached headlight beam asset, with night-tinted materials and no additional fullscreen shade. See [night presentation](night-presentation.md).
- **Backward compatibility:** saved tracks, scores, preferences and Android update identity must survive normal upgrades. Record a migration plan before changing schemas.
- **Mobile usability:** two-finger interactions, pedal/steering combinations, viewport/safe areas and clear states are first-class constraints.

## When adding a feature

Identify the **owner of the rule**, the **authoritative data structure**, the **ports**, and the **consumer(s)**. Prefer introducing one clear operation at the right level over adding conditionals to `AppController`, `RaceScene`, and the UI simultaneously. If multiple consumers need the same derived geometry, compute it once at the geometry boundary and reuse it.

## Single-ruleset storage upgrade

- Scores: merge valid Arcade records from `trackforge-highscores-v2` and any
  not-yet-migrated v1 records into `trackforge-highscores-v3`. Uncategorised
  historical scores remain visible as legacy only. Deduplicate by category,
  car, difficulty, time and recording date; retain the normal top-five policy.
- Ghosts: migrate v1 Arcade keys into the v2 bank by removing only the final
  ruleset component. Preserve revision, direction, laps, frames, cuts and
  splits; keep the faster duplicate. Never import Simulation ghosts.
- Race Again: use the existing v2 setup if present, otherwise migrate the
  last compatible v1 Arcade setup. Preserve the original track identity.
- Preferences: read the old committed snapshot, not potentially stale
  individual mirrors. Previous manual throttle becomes the manual pedal
  preference; a new explicit pedal selection takes precedence.
- The score and ghost banks commit their migration state atomically with their
  contents. Legacy source keys remain untouched for recovery or rollback. If
  the new write fails, old compatible data stays readable and the migration
  retries on later access. Do not evict ghosts solely to make migration fit.
  Once committed, old banks cannot resurrect deleted scores or overwrite newer
  data. No track, creator or player identity migration is required.

Verification: `npx vitest run tests/infrastructure/singleRulesetMigration.test.ts tests/infrastructure/storage.test.ts tests/infrastructure/scoreRetentionEfficiency.test.ts tests/application/ghostReplay.test.ts tests/application/lastRace.test.ts` followed by the standard CI gates.

## Backend API module ownership

`apps/api/src` is organized by capability rather than as a flat directory. Keep handlers, implementations and contracts in their owning source module; mirror these capability folders under `apps/api/tests` for focused tests:

| Directory | Responsibility |
| --- | --- |
| `account/` | Account lifecycle and deletion |
| `admin/` | Administration and operational routes |
| `admin/cups/` | Administrative cup management |
| `auth/` | Authentication, sessions, client versions and player identity |
| `cups/` | Cup scheduling, courses, scoring and leaderboards |
| `http/` | Shared HTTP transport, status and error helpers |
| `infrastructure/` | Configuration, Cosmos DB, compression and connectivity |
| `marketplace/` | Track discovery and marketplace operations |
| `migrations/` | Versioned migration implementations and registry |
| `moderation/` | Content safety and moderation |
| `progression/` | XP, progression, rewards, paint economy and live events |
| `racing/` | Ranked races, race proofs and records |
| `social/` | Friends, inbox, announcements and challenges |
| `tracks/` | Track storage, publication and synchronization |
| `verification/` | Replay validation, workers and verified ghosts |

Keep only the API composition root (`index.ts`) and separately loaded worker/service entry points at the source root. Place new production modules in `apps/api/src/<capability>/` and their tests in `apps/api/tests/<capability>/`. Cross-capability composition tests may live at the test root; architecture contracts live in `apps/api/tests/architecture/`. Tests must not live in the production source tree. Use explicit imports from the owning module; avoid adding root-level compatibility files or generic barrels merely to hide dependencies. Preserve existing route, persistence, authorization and worker-loading contracts when reorganizing modules. The source-layout regression test enforces both the root exceptions and the separation of production and test code.
