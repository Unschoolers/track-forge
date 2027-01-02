# Weekly Cup authoring

The shared event catalog is `src/domain/race/weeklyEvents.ts`. Both the game and API resolve the same UTC week, featured vehicle, track IDs and optional reward. The current Vintage Cup is a complete working example. There is no per-event conditional in the calendar, Cup UI or settlement.

## Weekly Cup lineup in Studio

1. In **Create Cup**, choose the date, title and featured car. Check **Schedule** for the actual window. The date identifies the Cup, while a shifted calendar can move its start.
2. In **Build the lineup**, choose 1–12 distinct tracks in any order. Open **Choose a track** to browse **My Tracks** (synced creations) or **Published**. Filter by Race or Drift, search by name, and sort published tracks by date or popularity. The selected track sets the discipline. Race has editable laps, lighting and weather. Drift uses its saved clock and laps and the same editable lighting and weather. Conditions are visual only and participate in the frozen revision and proof binding. File imports and Drift presets remain available inside the picker. Move or remove a round to change the order. The featured stock car applies throughout.
3. Set the usual Weekly Cup rewards. **Validate and review** calibrates up to two rounds at a time. Each worker tries 192 candidate lines. It continues to 384 if it has no scoring finish, lacks an earlier result for comparison, or improved by at least 1% of the current target over its last 32 attempts. Drift splits the budget equally between automatic and manual pedals. A worker reserves room for the extension in the percentage and reports 100% on completion.
4. Inspect the best time, positive Drift score and any repeated trouble spots. Save the private draft to freeze the targets. Keep Studio open for **server verification**. The preview tapes go directly into the existing private practice queue. When you adopt stronger targets Studio reuses the exported inputs for fresh server verification. The separate **line optimization** meter tracks background work. You can leave once verification completes. Reopen **Saved drafts → Verify and optimize** to resume missing certificates and check progress.
5. Publish as soon as all certificates match and schedule, storage, reward and release checks pass. Publication never waits on optimization. An improved line cannot change this Cup. Once optimization finishes, **Review stronger targets** shows the old and new values and asks before saving a separate private draft. It preserves the courses, stock car, clock, conditions and rewards. Every round needs fresh verification. **Export best lines** retrieves the completed search tapes.

Each round has the same 1,000-point ceiling. Matching a target earns 500 points. Doubling performance in either discipline (halving Race time or doubling Drift points) earns 666.667 points. A finished zero-point Drift scores zero for that round. Running out of time leaves the run incomplete. Players can train any round locally. Scored runs are solo, with no rival ghost. The usual shared starts, restarts, season placement and Weekly Cup reward rules apply once per Cup.

For example, a Drift, Race, Drift lineup pays 1,500 points for matching all three targets. The two Drift rounds contribute twice as much together as the one Race round. New lineups use the same scoring even when all rounds are Race. Previously saved Cups keep their original rules and leaderboard. Reusing their courses creates a separately calibrated draft.

The automatic schedule and new verified stock or tuned time trials use elapsed time. Their frozen revision records the microsecond timing rule. Each verified round contributes its full time to the total. Existing drafts and published Cups retain the timing rule of their saved revision.

## Reading calibration evidence

Open a round’s attempt count for the finish, invalid, cut-short and duplicate counts. Cut-short candidates include slower lines that could no longer beat the current time. They do not count as recoveries. The latest improvement and recent gain measure the search. They cannot predict player completion rates or prove a globally optimal line.

Course percentages start at GO and span all configured laps. The strongest observed location for each type of issue is shown in five-percentage-point buckets. A trajectory counts at most once per type per bucket. Inspect repeated recoveries, misses, cone exits and timeouts. A narrow finish has at most two seconds left. Possible shortcuts require a finished Race with a substantial measured distance saving on a grounded off-road excursion. The check skips crossings and alternate routes to avoid flagging intended paths. These observations never disqualify a track.

The comparison uses the actual Weekly Cup formula on both improved lines. A large difference in Cup points means the solver found more room to improve against one saved target. Consider reviewing the stronger pair. Equal points at target do not imply equal difficulty for humans.

### Compare a Race and Drift pair offline

Run `npm run --silent qa:cup:lines -- --race track.trackforge --drift layout.json --car blue --laps 1` with a Race export and a single Drift layout. The same stock car drives both rounds in clear daylight. The lap argument applies to Race. The Drift file supplies its own laps and clock.

The tool prints progress to stderr and writes JSON to stdout. Each round uses the Studio reference as the shared start, resumes through serialized checkpoints and replays both finalists. Compare `whole` and `sectors` in microseconds for Race and banked points for Drift. When both references are valid, `cupPoints` shows how each best finish would score against the initial pair. The command runs locally and cannot certify or publish a Cup.

## How the solver anticipates turns

Training and the Race search use the same lap and gate indexing and fractional crossing clock. After the shared start, the checkpoint search can use one in five trials to revisit a promising gate from a losing run. It can change inputs before the gate when that sets up a better approach. Every retry continues from the actual simulated vehicle and controller state.

- **Race** looks for an earlier crossing with at least as much exit speed. On a new approach the solver looks for the next braking or turn-in input in the simulated run and tests changing the lead-in. The fastest clean finish wins.
- **Drift** looks for extra banked and pending points with the chain intact and enough time for the existing remaining route. A slower line can qualify. The course’s signed bend IDs identify the next transition even while the driver is steering against the slide. Only points banked by the finish count. Manual and automatic pedals are evaluated separately.

The original search remains in contention because a faster gate or bigger slide can compromise the next corner. Studio uses the better complete replay from the two searches. A track can have different optimal approaches with different cars. The optimizer makes no changes to live opponents or player physics.

## Background search operations

A saved draft queues one job per round in the existing inbox partition dedicated to owner calibration. The key covers the immutable draft revision, round and packaged optimizer digest. Each successful batch saves a compressed, bounded search state including the best and frontier trajectories, random sequence position and aggregate evidence. Each round has a 3,616-attempt budget. A whole-run search and a checkpoint-guided search each get 2,000 attempts and share the identical first 384. The progress meter counts that work once. Both options run in the same worker, so a second strategy does not increase worker concurrency. Completed evidence can be reused for a new target pair only with identical courses and driving settings. Saving a copy never copies proof receipts.

Studio requests advance queued work while open. The Azure timer `trackForgeCupOptimization` checks one partition every five minutes and continues pending jobs after the browser closes. The host admits at most two optimization workers at a time. Worker batches probe the course cost before choosing a checkpoint boundary. The timer has a two-minute dispatch budget. A worker has a 45-second deadline and a 90-second conditional lease. Interrupted jobs resume from their last committed batch. After two consecutive failures choose **Resume search**. Progress queries omit the checkpoint. Jobs expire after 30 days. Opening the draft after expiry or an engine change starts a fresh search. Drafts, verified receipts and published scoring are independent of that expiry.

Build the API and run the Cup job and worker tests before deployment. Confirm the timer is registered and enabled, inbox TTL is active and the deployed API contains `cup-optimizer.mjs`. Rehearse by saving a private draft, closing the tab, and reopening it after a timer cycle. Check that progress advances, saved targets stay fixed and publication still requires all certificates. To roll back, revert the Studio and service together. Old optimization rows expire without touching Cup records.

## Built-in weekly release checklist

1. Create or select three race-ready tracks. For existing built-ins, reuse their IDs. For player exports run:

   ```sh
   npm run cup:import -- Desert.trackforge Rally.trackforge Ghostly.trackforge
   ```

   The command uses the existing signed/unsigned track importer, validates all three courses, preserves geometry, terrain, start, checkpoints and attribution, strips source ghost/signature data, and writes immutable JSON course snapshots. Stable content-derived IDs and revisions prevent overwriting earlier courses. The printed IDs are ready to paste in the event catalog. New files under `src/domain/track/courses/` are discovered automatically.

2. Append a typed entry to `WEEKLY_EVENT_FEATURES` (the production `WEEKLY_EVENTS` list is derived from it):

   ```ts
   {
     kind: 'weekly-cup',
     id: 'winter-challenge',
     definition: {
       date: '2027-01-11', // Monday, 00:00 UTC
       id: 'winter-challenge',
       kind: 'special',
       title: 'Winter Challenge',
       car: 'green',
       trackIds: ['official-harbor-grid', 'official-canyon-run', 'official-greenway'],
     },
     preview: { mode: 'placement' },
   },
   ```

   A special event inserts a week without consuming a standard vehicle slot. A standard override consumes the normal slot; omit its car to keep the automatic featured vehicle. Without an entry the normal rotation continues, using the existing calendar-based course rotation. Weekly dates and leaderboard IDs remain stable. Paint bonuses follow the featured car.

3. Optional additional podium reward: `extraReward: { skinId: 'yellow:vintage', topRank: 3 }`. The skin must be registered for the explicit featured vehicle. Standard racer card awards remain automatic. A genuinely new skin requires its artwork, ownership/equip support and registered grant handler once; subsequent events reference its ID without changes to settlement or UI. No server/client grant logic is authored per event.

4. Run the fast event checks and full CI:
   ```sh
   npx vitest run tests/domain/weeklyEvents.test.ts tests/domain/vintageCupCourses.test.ts tests/ui/cupModal.test.ts
   npm run verify
   ```
   Run the API verify gate in apps/api. Test actual laps on new courses; geometry readiness does not prove a successful finish. Verify the event before its Monday boundary.

5. Merge and deploy **both API and client** before the event starts. This is code-defined scheduling, not live remote configuration. Old clients must be updated to participate in a changed event; the existing score protocol is not a proof of exact course completion for clients that omit ghost recordings.

## Invariants

- Never modify or delete a started or historical catalog entry or its course snapshots. Append future weeks only. Use a new course ID for any changed geometry.
- Keep dates, course order, server settlement, and reward registration shared. Duplicate dates/IDs, non-Mondays, invalid lineups and mismatched reward cars fail catalog validation; CI validates every referenced track exists and is race-ready.
- No Cosmos migration or manual weekly entitlement edits are required for existing reward types. Do not silently fall back to another track.
- Keep the classic, curated and automatic regular course pool unchanged unless deliberately designing a versioned new ruleset.

Cup Studio is the owner interface for authoring and checking Cup rewards. New feature types must satisfy the [seasonal contract](admin-dashboard.md#mandatory-seasonal-and-reveal-contracts).

## Owner-only Cup Studio staging

Admin Studio can create a private draft from three exported tracks, an event ID, title, future Monday UTC date, featured car and optional compatible podium skin. The API uses the existing race-readiness validator, validates the compiled schedule, freezes the ordered file bytes, and computes an immutable SHA-256 draft revision. Save requires an explicit confirmation of that exact revision; changes require another preview. Delete requires confirmation. Drafts live in the existing inbox container under the reserved admin-cup-drafts-v1 partition and are accessible only to the configured administrator. No draft is included in production event resolution, and no grants, player records or announcements are written.

This is staging only. Downloading frozen track files allows manual practice through the existing track import and custom Cup UI, but is not proof of completing the exact solo Weekly Cup. Full owner-only in-game testing, test receipts tied to the revision, scheduling/publishing, authoritative remote track resolution, client capability checks, settlement/paint rotation integration and cancellation are subsequent release gates. Do not add a publish endpoint until those are implemented and verified. The initial staging slice does not require a game release. Combined serialized draft size is limited to 1.5 MB to stay within Cosmos item limits. The latest 50 saved drafts are listed.

## Server configuration contract (migration foundation)

Authenticated game clients can request `GET /trackforge/weekly-cup` (or `?week=<UTC Monday day ID>` for a completed week). The response includes `schemaVersion: 1`, a SHA-256 revision, `source: "bundled"` and the resolved snapshot of the car, ordered course IDs, rewards and UTC boundaries. The shared decoder validates the shape without resolving the local calendar. The canonical revision identifies the exact snapshot, not proof of course completion. Future weeks are not exposed.

This endpoint is read-only and does not yet resolve remote published manifests. It explicitly reports the bundled source. Client cache, remote course transfer, authoritative active manifests, atomic score admission and owner publishing remain release gates.

## Week manifest persistence (internal migration foundation)

The internal manifest store uses the same reserved `weekly-cup:<week>` inbox partition as the history migration. The point-addressed manifest carries an exact snapshot revision and admission state (open, locked, closed). Content-addressed revision records retain old definitions; their existence does not prove activation. Replacing an open manifest and locking it for its first result both compare the same Cosmos ETag. A concurrent loser receives a conflict and must refresh. Locking is idempotent for the same active revision; stale revisions, completed weeks and corrupt snapshots fail closed.

Only future weeks may be initialized by this primitive. An absent active legacy week might already have scores, so it must not be automatically created or replaced. The compatible-client cutover and migration must establish its admission boundary separately. No public write route or gameplay integration exists in this slice; owner authorization, course availability, test receipts, cancellation, score/settlement integration and client compatibility remain mandatory gates before using these primitives in production. A result admission lock may conservatively survive a later failed leaderboard write. Revision content is retained even if a concurrent replacement loses; the manifest alone selects the active revision.

## Client compatibility preflight

The online solo Cup start fetches the requested week using the existing authenticated cloud transport and validates its versioned configuration before requesting the leader ghost. The compatibility client accepts only a bundled response whose exact settings match its local calendar; incompatible or unavailable responses prevent a race start, rather than silently selecting different courses. Deploy the API before releasing this client. The observed revision is retained in the checkpoint and completed outbox identity, including across save/reload. Legacy checkpoints remain readable.

This is not remote Cup playback yet: the garage, course lookup, resume, ghost and reward flows still require migration. The revision is not yet sent with score submission or checked for admission by the leaderboard. Remote course caching and revision-aware resumes/publication must be completed before owner publishing is enabled.

## Remote course storage and delivery

Validated draft exports can be projected to public frozen track snapshots, retaining race geometry and creator attribution but excluding private routing metadata, signatures, discovery codes and embedded ghosts. The existing draft source digest identifies each immutable course; a separate SHA-256 digest verifies its frozen payload. The API validates all three rounds before create-only writes in the reserved course partition. Repeated writes of identical content are safe; conflicting bytes are rejected. The manifest must not be activated until every course is stored successfully.

Authenticated `GET /trackforge/weekly-cup/course?week=...&revision=...&trackId=...` serves only a course referenced by the selected current or historical manifest. Future events and unactivated candidates are not downloadable. The client transport and six-course in-memory cache validate the selected course and its payload digest before returning an immutable seeded track. The cache is not yet wired into race launch or durable offline storage. Configuration resolution, owner publication, gameplay admission and remote race integration remain release gates.

## Private publication preflight

Cup Studio can check publication readiness for an exact saved draft. Owner-authenticated `publication-preview` rechecks the draft digest, source export digests, schedule, registered rewards and frozen course payloads without writing any public records. The response identifies the prospective configuration revision and ordered course digests, and distinguishes future, replaceable, legacy-active, locked and completed targets. Eligibility is only a point-in-time observation; a future publishing operation must recheck it and use the manifest ETag fence. `practice-course` returns an individual frozen course for the exact requested revision, only through the owner-authenticated draft route. Neither action records a practice completion or enables publication. The in-game practice runner and completion evidence are still required, as are compatible-client and economy rollout gates.

## Revision-aware race preparation and playback

The game fetches the selected definition before opening the Weekly Cup garage and checks the revision again on confirmation. Published course IDs load through the immutable cache, outside the editable track library. The checkpoint freezes the complete configuration; race ghost recording, local score decoding and publication use that snapshot, and publication sends its revision. An unfinished revisioned Cup revalidates the current manifest and downloads missing courses before resuming. Completed checkpoints remain recoverable without downloading courses. Legacy Cup saves and non-Weekly Cups remain compatible. The hub calendar and paint/progression consumers still require integration before owner publishing can be activated.

## Private practice receipts

The game-facing `POST /trackforge/weekly-cup/practice` requires an authenticated game account matching the configured Cup practice owner. The list action returns only metadata for up to 50 saved drafts. Prepare, course, complete and receipt actions access the same private draft and prospective configuration as Cup Studio. Complete validates all three ordered solo ghost recordings against the exact draft revision, selected car, one-lap format, remote race revisions and frozen content digests. A create-only receipt in the reserved admin-cup-practice-v1 inbox partition binds that evidence to the exact draft/configuration/course payloads. Retries return the existing receipt; changed course payloads require new evidence. The owner dashboard may read a receipt via the private draft route. Only elapsed times and a digest of the decoded replay data are retained, not the replay frames themselves.

These receipts record structurally validated, owner-reported practice evidence, not independently simulated race results. No Cup admission lock, leaderboard, player wallet, score, reward or entitlement is written by the practice route. The game runner, dashboard receipt presentation, release verification and live publishing remain separate work. A receipt alone does not authorize publication.

## Authoritative Cup menu

When an authenticated compatible player opens Championship or navigates to Weekly, the menu fetches the current server definition. Both the hub and Weekly view hydrate the current lineup through the immutable course cache before marking the menu ready. A matching revision alone is insufficient to skip refresh if a remote course is absent. Failed course downloads keep the menu unavailable, with explicit retry in the Weekly view; no local substitute is allowed. A failed lookup is presented as unavailable rather than as a bundled event; obsolete async responses cannot replace a newer view. Existing unauthenticated and legacy adapters retain their bundled preview, which is not permission to start a remote competition. Remote start still revalidates the exact configuration separately.

## Publication commit and scheduled cancellation

The internal publication service requires the confirmed draft ID, prospective configuration revision and the expected target revision (null for an unscheduled future week). It verifies the exact private practice receipt, stores all immutable courses, verifies their stored digests against the receipt, and rereads the target before committing the selected manifest. Unselected stored course candidates remain inaccessible through player endpoints. The existing manifest ETag fence serializes replacement with first-score admission; locked, historical and uninitialized active legacy weeks are not replaceable. Creation of a future manifest and cancellation of a future override are refused within five minutes of its start; replacement is refused within five minutes of its end. The buffer reduces rollover exposure but is not an atomic clock fence. Cancel restores the bundled schedule as a frozen selected manifest rather than deleting the record or reopening a legacy fallback. Previous configuration revisions and committed rewards remain intact. Active cancellation is not supported.

Ranked submission and leader replay delivery now also validate deterministic remote track race revisions. Publication and cancellation are still internal services; the owner API and controls must not expose mutations before deployed client compatibility, paint-odds presentation, historical migration retirement and release verification are complete. The current service does not record an independent operator activation audit trail. No new feature flag is needed.

## Owner in-game practice runner

Save the private draft in Cup Studio. Sign in to the game with the same administrator account, open Championship → Cup testing, and select the draft by title, date and featured car. The runner checks the draft configuration and every frozen course digest before starting the first round. It uses the same one-lap solo setup and selected car as the published Cup, with the player's existing tuning. The three-round test lives only in memory: leaving restores the previous track and does not modify Cup checkpoints, personal scores, saved ghosts, career XP, quest activity or rewards. Replays are captured for the receipt only. Finish all three rounds and select Save practice receipt; Cup Studio's Check practice receipt action reads the evidence for the current exact draft and course projection. A failed receipt request can be retried from the final round. This is private client-reported evidence, not deterministic proof of completion. Actual deployed-device practice and rollout verification are still required before publishing.

## Live owner publication and release checklist

Cup Studio's Check publication readiness now includes the exact practice receipt and the existing production release minimums. When the target is eligible and compatible release floors are configured for all released channels, the owner can Publish scheduled Cup or Replace Cup. The confirmation includes the exact draft, prospective revision, expected selected revision and current minimums. The authenticated route rechecks the minimums, draft, receipt, course bytes and admission fence before committing. The calendar offers Cancel scheduled Cup only for an open future override, and restores the automatic rotation through the same conditional replacement mechanism.

Before the first live publication:

1. Deploy the API and Admin Center from reviewed main, but leave Cups on the existing schedule.
2. Verify the historical migration retirement is deployed (weekly-cup-history-v1 appears under Completed and retired). The owner reported a final zero-operation dry run; the retired legacy seeder must not be rerun against remote events.
3. Release and test the compatible native client, including an actual private three-round run, rewards, stale revisions and historical settlement. Use the existing GitHub release promotion and Promote Play version workflows to enforce the actual published minimums. The GitHub APK and Windows EXE share an enforced floor of at least 4030.1 (the tested frontend candidate containing the prerequisite Cup client work). If Play has not launched, its unset minimum is explicitly represented as null, and Play online access is rejected once the GitHub floor is active. A real Play minimum is required upon store rollout; confirm that the published AAB supports server-driven Cups. This numeric GitHub baseline is not evidence that a particular build was distributed; the Play version code is independently assigned and must be verified by the operator. Do not set a fictitious Play minimum, clear a released channel's minimum or lower an existing minimum.
4. Check the production client-version policy and actual installed builds. The owner confirmation explicitly attests that the historical migration and compatible-device checks are complete. The API verifies the configured floors and their exact confirmation, not independent store availability or physical-device execution.
5. Save the exact draft, practice all rounds, check readiness and confirm publication. Refresh the calendar after ambiguous responses rather than retrying blindly. The existing admission fence rejects stale or locked replacements.

No new feature flag is used. Legacy weeks without a persisted manifest use the bundled fallback and cannot safely be replaced once active. Dedicated storage uses the verified rotation below. Until production verification, no live publication should be attempted.

## Automatic rotation for verified Cups

Publish the first verified Cup in Race Control. After that, you can leave a week unpublished. The server checks the end of the last published Cup every minute. Your custom Cup takes priority until the existing five-minute publication cutoff. A private draft stays private.

When the cutoff arrives, `trackForgeVerifiedCupFallback` fills only the next empty slot. It uses the car and three courses shown in the forecast, rotating through the Classic and Curated tracks. Each round uses one lap, the track’s lighting and clear weather. Normal XP, placement cards, podium rewards and season credit follow the regular verified result rules. The fallback never copies special skins or custom racers. At rollover, Race Control shows the new current Cup and adds a fresh unpublished forecast at the end of the eight-week list.

The server takes course bytes only from the built-in catalog. It applies the usual race-readiness and replay limits, stores immutable course snapshots and verifies their digests before taking the schedule lock. Custom drafts still require owner practice certification. The server rechecks the schedule under the lock and creates the selection, revision and admission record together. Player attempts use the usual replay verification and settlement paths. The timer requires the existing verified-client release policy and dedicated Cup storage.

A delayed tick fills the current empty slot without moving its end, including after a calendar shift. If an outage spans entire weeks, the timer records each fully missed week with race admission already closed, one week per tick. Normal recovery finalizes the standings. No scores or prizes are manufactured. An ambiguous schedule write still needs operator review. Follow the [Cup recovery procedure](cup-container-cutover-plan.md) before changing a lock. No read route creates a competition. No new configuration or data migration is required. Rolling back the timer preserves published selections. Schedule the next Cup manually before its cutoff if rolling back.

### Historical automatic scheduling

The daily `trackForgeAutomaticCupSchedule` timer archives historical gaps and maintains the two-week forecast only for legacy storage. Its one-time initialization action does not apply to the verified rotation.

### Draft practice controls
Open Championship → Cup testing and select the saved private draft. No ID entry is required. The game downloads the three exact frozen courses and saves a receipt after all rounds. Individual track exports remain available under optional exports, but do not record practice; no multi-download practice-set button is needed. Checking publication readiness also updates the draft's practice status.

For the default featured vehicle racer, the Legendary card is the sole alternate-pose Weekly Cup racer reward and unlocks the matching account avatar. Top three finishers receive it automatically; legacy podium-racer ownership and equipment resolve to the Legendary entitlement. Historical manifest reward IDs remain unchanged for revision compatibility. The optional vehicle-body skin remains independent.

## Cup Studio redesign (phased)

The creation wizard separates Create Cup, Schedule and Saved drafts. Creation progresses through event identity, lineup, rewards and review, with required-field checks and preserved inputs on Back. The server remains the authority and the existing private practice and publication safeguards remain mandatory. This first UI slice does not alter the existing three-round wire contract. The existing custom Cup lineup validation, maximum and immutable reorder/remove helpers now live in the shared domain module `src/domain/race/cupLineup.ts`; the admin upload order reuses the generic reorder helper, preserving file selections. Custom Cup callers retain the existing exports. Further settings work should extend the same shared domain contract, not create a second engine.

The next contract slice replaces the fixed weekly lineup with an ordered 1–12 round definition (reuse the current custom Cup engine bound, not a new arbitrary three-round constraint). Each round references an immutable course plus laps, lighting and a registered weather ID. Default legacy settings remain one lap, existing course lighting and clear weather; point-to-point courses only support one lap. Preserve historical revision bytes for legacy snapshots; changed rules must alter the new revision and practice receipt. New client compatibility must be verified before custom rules can be published, using the existing release-policy boundary, not a feature flag. Audit all fixed three/four-round assumptions in draft storage, manifest/remote course readers, ghost validation, race/practice launch, leaderboard numeric bounds, reward settlement, local checkpoints and admin/player displays. Permit repeated courses only with explicit round-index identity and tests proving correct replay/receipt correlation. Retain current serialized size limits and give clear errors for exceeding them. Subsequent wizard work adds track selection, reorder/remove/add, per-round settings and exact preview; no unsupported controls are displayed in the current slice.

## Configurable Cup rules

Cup Studio now supports one to twelve distinct immutable track snapshots, each with one to ten laps, day/night and the existing clear/thunderstorm/snowstorm weather registry. The custom Cup lineup bound and immutable reorder/remove rules are reused. Round cards keep their settings and selected file together when moved, and the server rejects multi-lap point-to-point exports. A new draft defaults to three rounds, one lap, day, clear; legacy saved drafts used their track lighting and the editor explicitly asks the owner to review conditions when reusing them. The original three-round contract remains accepted for old drafts. Repeated identical track snapshots are still rejected; ordered per-round identity would need further replay and receipt review to relax that invariant. Existing 1.5 MB draft and 900 KB combined replay bounds remain.

The ordered `roundSettings` array is optional only for legacy snapshots. New settings participate in draft and manifest revisions; legacy canonical bytes are unchanged. The same round configuration drives private practice and published races, and replay validation checks configured lap count and explicit difficulty/lighting/weather. Receipt length and final-round UI follow the actual lineup. Existing score ranking remains elapsed time; leaderboard numeric bounds accommodate 12 rounds. Weather remains presentation-only in the current engine. No automatic difficulty or physics changes.

Publishing a configured draft requires the existing publication and practice gates plus a protected release promotion carrying `cup-round-rules-v1`. GitHub APK/EXE promotion records the new compatibility floor; Play checks the exact AAB source contract before recording it. Existing published events and legacy drafts remain supported. Deploy API/admin first; release and enforce the compatible APK/EXE (and Play version if online Play is released) before publishing configured Cups. Do not manually set capability markers to bypass promotion. Device practice/receipt and actual published multi-lap finish remain release acceptance checks.


## Selecting courses in Race Control

Each round can use the My Tracks or Community catalog, or retain manual file import. My Tracks reads the authenticated owner's ordinary personal-sync records, excludes imported/inbox/system tracks and validates race readiness with the packaged game codec. Existing sync metadata has no title or thumbnail; the admin list inspects at most ten current records per page and returns only metadata. Search may therefore require advancing through pages. Community discovery reuses the moderated marketplace listing, including name/author search and New/Top sorting. Selection resolves the exact displayed revision and validates it again; a changed or hidden revision is rejected. The selected export bytes flow through the existing draft preview, confirmation, certification and immutable publication path. No cloud schema or game-client changes are required.

New event IDs are generated from the title, date and a random suffix. A reused saved draft retains its existing event ID. Server validation remains authoritative.

### Draft metadata corrections

Saved private drafts have a separate title/date copy action. The old draft remains immutable; the new draft has its own revision and records a bounded list of source title/date identities. The server reconstructs each original revision from the exact frozen course bytes and unchanged competitive definition. Publication preflight and private practice can reuse only genuine certificates matching the current verifier physics, exact round index and canonical course digest. Changing the car, race settings, lineup, rewards or event ID still requires new certification. The date remains a nominal Monday, and an active effective Cup cannot be edited through this action; the target must still be future. This does not move a published Cup or enable publication. Legacy practice receipts are not promoted into certificates.

Immediate dedicated advance shifts every later Cup and requires the shifted-calendar-compatible client release. The preview is not a cutoff commitment; the actual server cutoff is returned after the live schedule mutation. The date editor remains a UTC-midnight operation.

For published future Cups, Edit schedule date moves the selected start earlier by shortening the preceding future Cup and shifting subsequent windows. It cannot alter the current Cup. Use the explicit active end-date control for the immediate successor. Later extensions and reordering are not supported by the shortening contract. No recertification is required for a successful date correction.

### Reviewed cosmetic-only verifier compatibility (December 17, 2026)

The completed-practice certificate matcher accepts one exact forward-compatible verifier digest pair. Archived production API artifacts [49980666962](https://github.com/Unschoolers/track-forge/actions/runs/49980666962) and [50182254226](https://github.com/Unschoolers/track-forge/actions/runs/50182254226) were extracted and their SHA-256 hashes verified: `b5696474481cfa7cd356f90c30a9a2287c70eb1d4f60ba786b380655ebd82de5` and `5fd028fe82d72e494540debe340d4a41b4ec20b25be8ef3027b9284781265d94`. Their complete textual diff changes only the Monster Truck description and the registered cosmetic skin map. Existing accepted courses and driving/replay simulation remain unchanged. The original certificate digest, proof hash, metrics and stored record remain intact; revision, course digest, owner and round checks still apply. This exception applies only to completed private practice evidence and only in the reviewed forward direction. All other verifier changes still require exact digest matching. Official Cup submissions use the [original verifier pinned at issuance](weekly-cup-anti-cheat.md#official-cup-verifier-retention), including across deployments. Do not add compatibility pairs without reviewing the actual deployed verifier artifacts.

### Published reward corrections

Before a scheduled dedicated-storage Cup starts (and outside the five-minute start buffer), the owner can edit its optional featured-car podium skin in Race Control. Add, remove or change the rank using the registered skin catalog. The request confirms the observed reward and exact revision; the server rejects stale edits, active/closed Cups and concurrent gate changes. The selected manifest persists `rewardOverride` metadata (explicit null removes the originally configured skin). Race setup, certified snapshot/hash, practice certificates, race-proof identities and ordinary racer-card awards remain unchanged. Settlement, gifting eligibility and player presentation consume the effective skin rather than modifying the snapshot. There is no direct grant or migration. Future drafts still use the existing optional reward field. Older game clients may show the original cosmetic reward until upgraded; race proof compatibility remains independent of presentation.

## Optional racer assignment in Cup Studio

**Choose rewards** defaults to the original featured vehicle racer. An owner can select a published racer revision independently of the car or optional podium skin. A single selection supplies the placement cards and linked portrait. Common provides the artwork for any tier without an override. Review the exact racer before confirming publication. Draft identity includes this choice. The private manifest carries the assignment separately from the competitive configuration, so changing the racer leaves course proofs intact. Use [Edit racer reward](content-studio.md#changing-a-cup-racer-reward) to assign, switch or reset the full racer on an eligible scheduled, current or most recently finished Cup before placement distribution. The optional podium skin keeps its separate start-time restrictions. Existing awards, bundled Cups and competitive race snapshots retain their original behavior. Public Cup presentation metadata exposes the published racer assignment independently of the optional skin, with preview access restricted to that Cup revision. See [Content Studio](content-studio.md#racer-rewards) for release timing and compatible-client requirements.

### Training a published round

Train uses the round’s car, lap count, weather and lighting. A point-to-point course finishes after one run. Online verified rounds use the Cup rival picker and default to the world leader. If the selected replay is missing, training tries the leader, then runs solo. Restart reuses the loaded opponent and resets the race clock.

The HUD and results show the best completed race, best lap, last lap and the last lap’s difference from the previous best. These figures stay in memory across restarts and clear on exit. Training never consumes Cup starts or retries, saves a replay, submits a time or grants rewards.

### Private Drift Cup authoring

The Drift Studio view imports deterministic calibration artifacts produced by `npm run qa:drift:calibrate`. It independently replays the clean scoring witnesses and holdout perturbations in a worker, displays each observed trajectory and its sensitivity separately for manual/automatic pedals, and exports locally reopenable ordered drafts with a single featured car and frozen build. Importing a private report into a lineup reuses the course and clock only. Studio recalculates every reference for the selected stock car. See [Discover clean scoring lines](drift-prototype.md#discover-clean-scoring-lines-and-prepare-a-drift-cup) for the calibration command and interpretation.

## Automatic Race verification in Cup Studio

1. Upload or select the tracks, review the schedule, featured car and rewards, then save the private draft. **Saved drafts → Verify and optimize** repeats the process on an existing draft.
2. Studio opens the frozen exports and starts a browser worker for each missing certificate. It stops at the first clean finish or 2,000 attempts. Separately, **Line optimization** tracks the server’s search for the best lines using the stock featured car and selected lap count. Each winner must replay cleanly from GO.
3. **Server verification** counts certified rounds. Each missing round's first clean finish enters the owner's single practice slot in turn. Studio sends the recorded inputs as soon as it receives the session. The server replays every tick against the saved course, setup and current physics. You can publish once the server certifies every round and the publication checks pass. Existing valid certificates are reused. Manual practice remains available if a worker cannot finish.
4. Once all certificates are present, Studio checks publication readiness again. **Publish scheduled Cup** or **Replace Cup** requires the existing release, storage, reward, schedule and concurrency checks and explicit confirmation. Searches can finish after publication. **Export best lines** retrieves the final server results for analysis. Improvements never overwrite a certificate or published Cup.

The server recognizes automated sessions by a dedicated track ID derived from the Cup revision, round index and frozen course digest. Only the authorized Studio action issues these sessions. The game cannot submit a Studio line. Manual practice, rehearsals, ranked races and competitive Cups retain their elapsed-time checks. All sessions retain their actual issue and receipt times, expiry, input limits and finish checks. Mixed Cups also require an exact match to the saved targets.

Deploy the API before refreshing Studio. Already submitted runs and completed certificates remain valid. A session issued by the previous API still uses the original timing rule. Let an open check finish before refreshing, or wait for the old slot to expire.

Keep the admin page open until verification completes. Switching dashboard tabs preserves work. Signing out, refreshing, closing the page or starting another search ends local proof collection. Background optimization continues. Completed server certificates survive. Submitted proofs can still finish. Resume the original draft first if interrupted. An unsubmitted session can reserve the slot for up to 15 minutes. The limit is 24 new sessions per owner per UTC day.

Standalone Drift Studio remains private. For a scored Drift round use the [Weekly Cup lineup](#weekly-cup-lineup-in-studio).
