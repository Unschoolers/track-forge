# Server-driven Weekly Cups — delivery plan

Status: proposed migration. The initial domain slice permits explicit Cup resolution for lineups, scores and ghosts. The live calendar remains bundled until the coordinated cutover.

## Contract

The Admin Center authors and schedules events; the API is authoritative for published definitions, competition eligibility, track snapshots, race settings, paint boosts and reward settlement. Clients consume validated immutable event revisions. Never add a mutable global calendar to the game or a second independent reward resolver. Existing week IDs, historical leaderboards and earned/claimable rewards remain readable.

For the initial release preserve Monday UTC boundaries and three solo rounds. Extend the protocol with supported lap, direction, weather and reward settings only after every validator and client consumer understands them. Arbitrary event durations need a separately verified settlement and quest-period contract. New artwork or mechanics not supported by installed clients still require a client update.

## Six ownership slices

| Slice | Owner and work | Gate |
| --- | --- | --- |
| 1 | Shared domain: explicit resolver, event snapshot schema/version, revision identity, validation and rotation | Historical parity; score and ghost validation agree |
| 2 | API/storage: immutable published manifests, content-addressed track exports, scoped point reads, draft/test/publish/cancel transitions, idempotent migration | Owner auth, bounded payloads, conditional writes, no partial publication |
| 3 | Client: API adapter, validated course import and cache, freeze revision in checkpoint/outbox, stale-revision recovery, compatible update policy | Remote Cup roundtrip, offline/reconnect, unchanged custom Cups |
| 4 | Backend gameplay/economy: score, ghost, podium and paint consumers use the authoritative manifest | Reject stale results; historical claims remain idempotent; no duplicated reward rules |
| 5 | Admin: calendar, current/upcoming editor, draft validation, private practice, publishing, cancellation and audit | Liquid Glass, mobile-first component tests, duplicate-car warning |
| 6 | Integration/release: migration dry run, concurrency/rollback scenarios, version floor and production smoke | Review each slice; API first, compatible client next, publishing last |

Separate remote branches for independent files; integrate the common contract before dependent branches. Do not enable publish while any required consumer still resolves active events locally.

## Storage and publication

Use compact, versioned week manifests with immutable revision IDs and references to frozen track bytes; never embed an unbounded calendar or history in a single item. Keep private drafts isolated from published data. Verify the partition scheme against existing Cosmos containers and lifecycle/account deletion behavior before provisioning. Prefer scoped point reads and conditional ETag updates. Track content must be validated, available and immutable before its manifest can be activated. Bound sizes below Cosmos item limits and cache by content revision. Only the owner-authenticated API can publish.

A started event may be replaced only before its first accepted result, with a race-safe admission fence. Do not implement a read-count-then-write check across partitions: concurrent publication can invalidate it. An atomic compare-and-set lock on the same authoritative week record must serialize replacement and score admission; a successful admission may conservatively lock the week even if the subsequent result write fails. Reject stale revision submissions and resumes explicitly. Preserve prior revisions for audit. Completed events and their settlement inputs are immutable. No destructive reset of player progress.

Default auto-rotation is resolved on the server, freezes each published week, and warns about consecutive identical featured cars. A manual override must not unexpectedly alter historical definitions. The same resolved car drives Cup and paint features. Future schedule changes cannot rewrite a frozen week.

## Migration and rollback

1. Dry-run seed of elapsed weeks using the existing calendar; compare IDs, track order, featured car, rewards and settlement inputs. Do not rewrite existing leaderboard or grant records. Idempotently persist only missing manifests; fail on conflicts.
2. Deploy compatible API before client rollout. Keep existing behavior for old clients during migration; do not publish incompatible events while they can still submit. Use the established minimum-client version mechanism, not a feature flag.
3. Release the compatible client, verify the production version floor and actual remote Cup play, then permit Admin publication only after all gates pass. No APK release is needed for subsequent events within the supported contract.
4. On storage/network failure fail closed for ranked admission and reward mutations. Offline practice uses a validated cached revision and cannot become a ranked result for a stale event. Rollback must preserve published revisions and grants; never silently revert to the bundled calendar for a remote week.

Verification: focused domain and API tests, component tests, frontend/backend required gates, owner/non-owner deployed checks, migration dry-run/apply parity, simultaneous first score and replace, stale cached Cup, previous-week settlement, and actual mobile practice. Keep publishing unavailable until the full release contract is proven.

## Server consumer integration

The configuration endpoint, leaderboard car selection, round/ghost validation and podium settlement resolve the selected persisted snapshot. During compatibility rollout, only a genuinely absent week manifest uses the bundled definition; storage errors propagate. Future-only manifest initialization remains necessary until a safe active legacy-week migration exists. Published results require complete solo recordings and the exact `cupRevision` before the atomic admission lock. Existing bundled submissions remain compatible. Published racer-card awards retain the server-issued revision so their featured car is not rejected by the bundled calendar decoder; this field is metadata, not a client grant credential. Only the verified settlement path grants awards.

This does not activate remote publishing. Before cutover, client garage/round/resume and submission integration, exact remote course/ghost revision verification, paint/progression consumers, tested owner publication, legacy fallback retirement and version floor must be completed. Do not activate a manifest for an existing legacy week with results.

## Featured paint reward resolution

Verified daily/weekly quest claims and driver-level paint claims resolve the current published Cup car once per request before the inventory transaction. Archived quest rewards resolve the week associated with the existing entitlement earnedAt, not the claim date. Pre-Cup weeks retain the legacy rotation. No probability, reward amount, wallet receipt or conversion changes. Missing legacy manifests retain the compatibility path; storage errors propagate. A same-week replacement affects new grants; committed receipts remain unchanged. Paint odds presentation must consume the same server configuration before publishing is enabled.

## Paint presentation

Inventory responses carry the featured paint car resolved by the server for the response's ledger week. The same resolution is reused for live quest and driver-level claims; event-claim responses preserve this metadata. Quests, Garage and My Paints display the confirmed car and existing domain probability table. If an older API does not send the field, actual cloud presentation omits unverified odds rather than inventing a featured car. The device-only preview still uses the bundled rotation. The ordinary inventory refresh updates the metadata; an already loaded screen is not a real-time subscription.

## Player Cup Training

The active Weekly Cup lineup exposes a per-round Train action. Training uses the
selected ready menu revision and the exact resolved course, featured stock car,
solo difficulty, lighting and weather. Training uses a read-only rival lookup;
owner certification and official Cup attempt flows are never invoked. Missing
or stale course/configuration data cannot be used to launch a different round.

On circuits, the application advances a finite lap goal ahead of the player as
accepted lap boundaries are crossed, so the physics engine and verified race finish
contract are unchanged and the car continues driving without a new countdown.
Point-to-point stages retain their real finish and may be retried without limit.
The training HUD shows current/last/best valid lap (or stage) time and the last
completed lap's signed delta from the previous session best. A negative delta
means an improvement. Recoveries invalidate the affected lap; the next valid
lap can still improve the best. Restarting the same training round retains its
best time; selecting a round or leaving training discards it. No world-lap record
is inferred from multi-round Cup times; a flying lap is not directly comparable
to a standing-start official round.

Training never records a score, ghost, replay diagnostics, driving-time event,
quest, XP, reward, race history, ranked proof or Cup attempt/start/retry. Cup
checkpoints and official session identity are not replaced or persisted. Exit
returns to the Cup menu. The session keeps only bounded in-memory timing; there
is no new storage, server endpoint, entitlement or physics compatibility version.

Verification: focused session, controller and HUD component tests, standards,
mobile portrait/landscape layout and unchanged packaged verifier digest. Existing
official Cup proof/attempt regression suites remain required.

### Training rival timing

Training reads the selected verified rival for the exact round and revision.
A missing or invalid replay leaves training available solo. Show ghost controls
the car while checkpoint gaps remain visible. The official laps use cumulative
splits. Once the player finishes those laps, each crossing starts the fastest
non-standing lap from the replay, with its own lap-relative splits. A single-lap
recording repeats its standing start. If neither stored nor reconstructed splits
are complete, only the original replay plays. Session-best timing stays separate.
