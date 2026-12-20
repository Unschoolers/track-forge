# Season Studio implementation plan

**Goal** — Launch and manage a full 20-level season from a phone. A scheduled release must work with the owner offline.

**Architecture** — Author private revisions, freeze the selected content, then publish through one server-owned release record. Resolve rewards against the revision that applied when the server accepted the earning event. Use a separate local player for simulation.

**Stack** — Strict TypeScript, Azure Functions, Cosmos DB, Phaser Web Audio, Liquid Glass, Vite and Vitest. [Product decisions and proposed defaults](../specs/2026-12-20-season-studio.md) accompany this plan. It targets [main after #1088](https://github.com/Unschoolers/track-forge/commit/7b6c15fcad91dccb78d6869c75cfa9fa850352f2). The work below is proposed. Checkboxes refer to implementation.

## Delivery at a glance

| Wave | Parallel assignments for Sol 6.2 | What the owner can try when it lands |
| --- | --- | --- |
| 1 · Private drafts | Agree on 1A first. Run 1B, 1C, 1D and 1E in parallel against its fixtures. | Duplicate Winter, change Cup windows, save incomplete work, reopen it. No live switch. |
| 2 · Author and rehearse | Freeze the asset reference and entitlement contracts. Start 2A–2E together. Add 2F after the shared editors and player views agree. | Assign every enabled slot, preview appearance and audio, simulate earnings and rehearse a complete launch privately. |
| 3 · Publish and operate | Use the signed-off manifest from wave 2. Develop 3A, 3B, 3C and 3D in parallel against fixtures. Gate the first real launch on all four. | Leave a release scheduled, inspect its history, compare outcomes and replace a live reward safely. |

One integration PR per wave. Each agent owns its narrow files on a remote branch named `feat/season-studio-<task>`. The integrator alone wires the registries, `apps/api/src/index.ts`, `src/ui/admin/main.ts`, Studio panel routing, inventory response and any shared writer. Commit the shared contracts before downstream branches start. Test the combined tree after every integration. Ask a fresh Sol reviewer to inspect the failure cases below before opening each PR for approval.

## Global constraints

- Keep the rules and defaults in the linked spec. Use the existing preview and gifting contracts. No feature flags, duplicate grant engines, separate player-facing reveal implementations or changes to vehicle physics.
- Follow [engineering](../../engineering-guidelines.md), [delivery](../../change-workflow.md), [testing](../../testing-guidelines.md), [menus](../../menu-design-system.md), [administration](../../admin-dashboard.md), [content](../../content-studio.md), [quests](../../quests.md), [championship](../../season-championship.md) and [gifts](../../admin-gifting.md). Keep cyclomatic complexity ≤20, cognitive ≤15, functions ≤80 code lines, authored non-test files ≤1,000 lines.
- Server UTC windows include the start and exclude the end. Treat all clocks in the simulator as local test inputs. Only registered accounts earn a pass. Both Winter tracks remain free. A device receives public revisions only.
- The first compatible release requires API, admin and game updates. New content can then launch without another app build if its reward and media kinds are supported. Defer billing, new quest formulas and bespoke gameplay.

## Review focus

1. A client updates an old inventory after a second season starts. A new field must survive every writer and no old spin is lost. See 1C and 2B.
2. An owner saves a new draft while a release is waiting. The selected bytes and framing must be the ones shown at approval. See 2A and 3A.
3. An early Cup change or a retry crosses midnight. Validate the schedule revision and preserve original acceptance time. See 1D, 2B and 3B.
4. A scheduler crashes or an account is deleted during a grant. Recover the same operation without partial public content or duplicate rewards. See 3A and 3C.
5. A preview is left open during an account switch. Discard temporary controls, requests and audio without making any live changes. See 1E, 2D and 2F.

## Shared contracts to agree before coding

The proposed module names below are relative to the repository root. Existing consumers are named in each task. Place shared pure definitions under `src/domain/progression/`. Use existing nominal Cup IDs and immutable content revisions.

| Contract | Decision |
| --- | --- |
| Season identity | Stable opaque season ID and monotonically increasing revision. Name, title and date edits never change identity. Use the original Winter ID and historical wire lane `founder`. |
| Slot identity | `welcome` is separate. Other keys are level 1–20 plus stable lane. The display label and lane access policy are independent. Empty is valid in a draft. A new reward assignment gets a stable identity reused for retries and cosmetic edits. |
| Asset reference | Typed kind, ID, immutable revision, optional variant and placement. Resolve private content only as owner. Capture required images, portraits and media as a closed set. A later “latest” pointer must never change a scheduled season. |
| Release | Private draft → validated scheduled revision → live → archived. Cancellation leaves an audit entry. Preserve approved revisions and effective times, including amendments. A failed job records retry or manual action separately from the visible lifecycle. |
| Eligibility | Resolve the active revision with trusted server time. Store the level, assignment and evidence used for each earned item. Keep player evidence, inventory and grant receipt within the same player partition. Never assume a Cosmos transaction spans players, assets and the schedule. |
| Authority | Every administrative command uses owner authorization, existing client policy, strict codecs, a supplied revision and idempotent operation ID. Stale data returns a visible conflict with private changes retained. Public clients only request released immutable content. |

For every task, add the named test first, reproduce the expected failure on the unchanged owner, implement, rerun to green, then commit and push its files. Use `npx vitest run <test path>` in the root for game tests or inside `apps/api` for API tests with the prefix removed. Extend a matching suite if present. Names marked **new** identify proposed files.

## Wave 1 · Private drafts and safe coexistence

### 1A · Shared definitions and validation

**Owner** — Domain. **New** `src/domain/progression/seasonDefinition.ts` and `seasonValidation.ts`. Adapt `winterEdition.ts` and `forgePass.ts` in that directory. The integrator extends `seasonalFeature.ts`, `seasonalFeatureRegistry.ts` and `giftCatalog.ts`.

- [ ] Add `tests/domain/seasonDefinition.test.ts` (new). Assert that duplicating Winter yields 30 spin assignments, 10 empty level slots, one empty welcome, no previous ID, assignments or approvals copied for collectibles, and an unchanged source. Check 40 vs 20 required active slots. Reject levels 0 and 21 as regular slots.
- [ ] Define `decodeSeasonDraft(raw: unknown): SeasonDraft | undefined`, `duplicateSeason(source: SeasonDefinition, id: string): SeasonDraft` and `validateSeason(draft: SeasonDraft, context: ReleaseContext): readonly Issue[]`. Each issue has severity, action destination, optional slot key and owner-facing reason. Reject malformed data on save. Only completeness and release checks wait until scheduling.
- [ ] Model Winter as an immutable adapter over its existing registered slots and welcome grant. No second hand-written Winter catalog. Ensure every reward declares gifting, reveal and access policies. Test unknown kinds, disabled-lane isolation, unsupported Premium and valid historical reads against `tests/domain/seasonalFeatureRegistry.test.ts`.

### 1B · Owner draft persistence

**Owner** — Admin API. **New** `apps/api/src/admin/seasons/drafts.ts` and `draftRoutes.ts`. Reuse `apps/api/src/admin/adminRoute.ts` and the conditional-write approach in `seasonCardFramingStore.ts`.

- [ ] Add `apps/api/tests/admin/seasonDrafts.test.ts` (new). Deny non-owners. Verify a double-tapped Duplicate returns one independent draft. Save 30/40, reopen on another device, then reject an old revision without losing the second editor's local input.
- [ ] Expose owner list, detail, duplicate and save commands under `admin/seasons`. Use a dedicated logical partition in existing approved admin storage, TTL disabled for retained revisions. Page summaries. Persist expected revision, actor, operation and timestamp. Use a conditional head and immutable revision writes in one partition. Store bounded references, never raw media in the season document.
- [ ] Provide `saveDraft(input: DraftWrite): Promise<SeasonDraft>` through the existing authenticated request port. Confirm no draft or private thumbnail can be read by a player.

### 1C · Historical reads and writer compatibility

**Owner** — Progression. **New** `src/domain/progression/seasonProgress.ts`. Adapt `apps/api/src/progression/{repository,progress}.ts` and `src/application/progression/cloudProgressWire.ts` with the integrator.

- [ ] Extend `apps/api/tests/progression/repository.test.ts` and `tests/application/cloudProgress.test.ts`. Round-trip a Winter row with no Cup field, two same-numbered levels in different seasons, existing card ownership and a pending spin through an unrelated paint or profile save.
- [ ] Add `readSeasonProgress(player, seasonId)` and a season-aware writer. Preserve the existing Winter projection and exact legacy receipt keys. Keep new inventory fields additive. Update the explicit document field list in `nextDocument`. Bound the active response and page older entitlements without losing unclaimed spins.
- [ ] Inventory every API, worker and recovery writer. Drain older binaries that could drop fields before new writes. Prove the previous compatible build round-trips new data. Prefer lazy reads of Winter over historical rewrites. If a migration becomes necessary, follow [the migration procedure](../../database-migrations.md).

### 1D · Calendar and feasibility

**Owner** — Scheduling. **New** `src/domain/race/seasonCalendar.ts`, `apps/api/src/admin/seasons/calendar.ts` and `src/ui/admin/seasonStudio/calendar.ts`. Read `apps/api/src/cups/{cupEffectiveSchedule,cupPartitionCalendar}.ts` and `apps/api/src/admin/cups/adminCupCalendarRoutes.ts`.

- [ ] Add `tests/domain/seasonCalendar.test.ts` (new). Assert four Winter windows span Dec 21, 2026 through Jan 18, 2027 exclusive. Check adjacent windows, internal gaps, overlapping seasons, custom Cup counts, partial UTC dates, a shifted Cup and capacities of 19 and 20.
- [ ] Implement `planSeason(startWeek, cupCount, calendar, neighbours): SeasonPlan`. Distinguish nominal IDs from effective windows. Allow forecasts in drafts. Extend the existing bounded Cup horizon with pagination or on-demand windows. Block launch if required selections are still unresolved or cannot be certified.
- [ ] Show UTC and local times, daily-only capacity and combined capacity. Count distinct attainable UTC dates and distinct eligible Cups, bound by 20. Do not equate a simulated date with a confirmed finish. Flag between-season gaps and short dates. Block overlaps, invalid sequences and a maximum below 20. Revalidate on the server.

### 1E · Phone-first library and overview

**Owner** — Admin UI. **New** `src/ui/admin/seasonStudio/{library,overview,draftSession}.ts`. Adapt `panel.ts` and `seasonStudio.css` there. The integrator owns `src/ui/admin/main.ts`.

- [ ] Extend `tests/ui/seasonStudioPanel.test.ts` and `tests/ui/adminSeasonNavigation.test.ts`. Verify focus returns to the same slot, an empty draft saves, publish remains blocked, and logout clears preview state. A late response from the previous owner must not repaint the page.
- [ ] Add an active hero, upcoming cards and folded history. Deep-link checklist issues to their first failed field. Include separate readiness for welcome, enabled tracks, required assets, banner and calendar. Use the existing Liquid Glass adapter, one primary action and safe-area controls. Preserve access to the current simulator and #1088 framing.
- [ ] Demonstrate Duplicate → Save draft → Reopen on a second session. There is no schedule command in this wave. Verify 320px portrait and short landscape.

**Integration exit** — A valid private draft survives reload. The bundled Winter experience and its historic grants remain unchanged. No new season is public.

## Wave 2 · Author and rehearse

Agree together on `AssetRef`, `EarnedAssignment`, a release resolver, a read-only preview player and a catalog of supported kinds. Supply a fixture with a scheduled private driver, a disabled lane and a later cosmetic edit. Run 2A–2E independently. Connect 2F to their public interfaces. No public schedule is created in this wave.

### 2A · Asset library and immutable staging

**Owner** — Content API. **New** `apps/api/src/admin/seasons/{assetResolver,assetBundle}.ts`. Extend `apps/api/src/admin/contentStudioStore.ts` and the existing per-kind stores.

- [ ] Add `apps/api/tests/admin/seasonAssetBundle.test.ts` (new). Freeze an approved private revision, edit its source and verify the older bytes still load for that release. Deny a player access by direct URL before launch. Cover missing variants, invalid dimensions, conflicting exclusivity and an attempted delete of a retained revision.
- [ ] Implement `stageAssets(refs, owner, expectedVersions)`. Capture a closed list of immutable media, framing and catalog metadata. Resolve historical artwork for earned items after expiry. Enforce private storage and authorization on every media path, including derivatives. Do not call the existing immediate publication action during staging.
- [ ] Extend authoring one kind at a time. Existing bundled reactions and toppers can be picked from their supported catalog. Enable draft creation for a kind only when save, entitlement, safe media delivery, unlock, equip, reveal, expiry and recovery all work. Check the same capability matrix on server and client. Apply size, format and ownership checks to uploads.

### 2B · Progression and grants

**Owner** — Player services. Adapt `src/domain/progression/{forgePass,forgePassReceipt,reactionLoadout}.ts`, `apps/api/src/progression/{progress,repository,forgeSpin}.ts` and `apps/api/src/cups/{cupPartitionOutcome,cupPartitionRewards,cupCompletionIntent,weeklyCupXp,cupPodium}.ts`. **New** `apps/api/src/progression/seasonGrants.ts`.

- [ ] Extend `tests/domain/forgePass.test.ts` and add `apps/api/tests/progression/seasonGrants.test.ts` (new). Try every 3-of-5 combination, two completed quests, five quests, a simultaneous Cup and daily at 19, first activity without advancement, retries and an unregistered player. Assert one welcome, one daily per UTC date, the existing all-five bonus of 10 cans and at most 20 levels.
- [ ] Capture trusted qualifying activity time, season and applicable revision. For Cup finishes use the valid final solo submission's original `job.receivedAt` after verification, including on recovery. Practice, incomplete, rejected and duplicate results grant nothing. Resolve a Cup crossing a boundary by the original acceptance time, independently of the standings roster. Test retries after rollover and archival.
- [ ] Persist pass evidence and assignment receipts conditionally with the player update. Deduplicate a final result across seasons as well as each season/Cup pair. Ensure neither previous XP delivery nor a terminal completion marker swallows pending pass work. Persist a retryable intent before finalizing delivery. Avoid coupling race admission to asset services or analytics.
- [ ] **Proposed boundary rule** — One lifetime pass credit per player and Cup, even if a shifted Cup spans two seasons. Select the earliest qualifying verified final admission, skipping pre-season attempts. Hold later qualifying candidates until earlier admitted proofs for that player and Cup are resolved. Rejected or superseded candidates never consume the credit. Separate the proof ID, player/Cup uniqueness record and player/season/Cup delivery receipt from weekly XP. Persist discovery of pending intents until acknowledged. Cover deletion and recovery, pre-season XP followed by an eligible retry and two distinct finishes across a boundary.
- [ ] Order level eligibility by trusted acceptance time, then stable evidence ID. At 19, admit a Cup under assignment A, amend to B, earn a daily, then verify the Cup. On success, the Cup owns level 20. Honor A plus the B replacement once, even if B was already delivered. On rejection only B applies. Reconcile delayed evidence against the ordered first 20, retaining earlier grants and deduplicating shared assignments. Assert identical entitlements after replay and recovery. Keep full evidence separate from the 20-credit client projection.
- [ ] Preserve historical `event:forge:<season>:<day>:<lane>` spin IDs and accepted legacy payloads. Record future rights by stable assignment, including slot, source and earned revision. Preserve claimed and unclaimed rights through archive and replacement. Prove concurrent spins consume exactly one right and replay the same result. Drive progression, ownership, inventory, gifting and reveals from the same definitions.
- [ ] Support free primary and free or disabled secondary. Allow draft-only Premium simulations. Reject a premium release before any public change unless a server entitlement verifier exists. Do not infer a purchase from a UI toggle. Test unknown and disabled kinds, and that grants never alter podium or championship outcomes.

### 2C · Reward editor and inline content

**Owner** — Studio UI. Adapt `src/ui/admin/seasonStudio/{rewards,cardFraming}.ts` and `src/ui/admin/contentStudio/{studioLibrary,studioPanel,racerLibrary,racerEditor}.ts`. **New** `src/ui/admin/seasonStudio/{rewardPicker,rewardGrid}.ts`.

- [ ] Add `tests/ui/seasonRewardEditor.test.ts` (new). Verify timeline and compact grid share assignments. Hide disabled items from distribution, keep welcome separate, swap twice, fill only empty enabled level slots, cancel an inline edit and recover after a stale asset response.
- [ ] Use an accessible slot button and the existing library picker. Show rarity, usage, restrictions, edition and draft status. Display the difference between an empty slot and a broken reference. Preview distribution by kind, rarity and lane. Keep labels independent of stable wire keys.
- [ ] Return from inline creation to the originating season, slot and scroll position. Reuse #1088 zoom, pan, reset, bounds and rendering. Save draft framing with the selected revision. Preserve the distinct, confirmed action for a global live update. A player's personal Home placement stays local. Expose swap and reset without drag gestures.

### 2D · Visual theme, music and sound packs

**Owner** — Presentation services. **New** `src/domain/progression/seasonTheme.ts` and `src/ui/admin/seasonStudio/theme.ts`. Reuse `src/infrastructure/feedback/{musicPlayer,phaserMusicBackend,webAudioAdapter}.ts` through existing ports.

- [ ] Add `tests/ui/seasonTheme.test.ts` (new). Check missing media, a muted device, two quick auditions, reduced motion, low graphics, switching apps and leaving the panel. Verify previous music resumes at most once and no temporary settings survive.
- [ ] Configure logo, banner, backgrounds, Home decorations, card scene, palette, bounded particle and reveal presets. Validate legibility, supported formats and fallbacks. Preview a slow or failed image load. Keep existing artwork for Winter.
- [ ] Provide a default sound pack and a small library of auditionable cues for progress, reveal, claim and completion. Allow owner music selection or upload. Validate licensing metadata, duration and size. Provide per-event fallback, independent music and effects levels and a stop control. Reuse audio lifecycle code. Keep Phaser out of the admin bundle.

### 2E · Player surfaces and client compatibility

**Owner** — Game UI. Adapt `src/ui/forgePassPresenter.ts`, `src/ui/modals/{forgePassModal,forgePassWheel,promotion,racerCollectionModal}.ts`, `src/ui/components/{passShortcut,seasonCardScene,seasonCardBack,racerReveal}.ts` and `src/domain/progression/winterCards.ts`.

- [ ] Extend `tests/ui/forgePassModal.test.ts` and `tests/ui/forgePassFlow.test.ts`. Add two editions of the same driver, swap seasons with an open modal, use an old client, redeem an archived spin and display an earned card offline. A failed refresh must not show an expired offer as earnable.
- [ ] Use a versioned public read model with safe capability checks and immutable cache keys. Revalidate on resume, login, release change and expiry. Support an upgrade notice for unsupported clients. Use an explicit Winter fallback only for historical Winter data. Keep the origin, earned edition and published framing on card backs and separate Cup rewards in Collection.
- [ ] Limit #1088's mutable outfit lookup and global action to the bundled Winter edition. Resolve newer art by edition, assignment and frozen appearance revision. A deliberate 3C visual correction applies to that edition's existing cards on refresh. Keep earlier versions for offline and audit use. Test the same driver in two editions while one is open offline and a correction lands on the other. Expect no crossover or grant.
- [ ] Retain #1088's player-selected driver cutout on Home. Show 3/5 daily progress and the existing 5/5 bonus. Put Cup credit in Weekly only, once per verified eligible Cup. Show the 20 cap and progress sources. Honor inactive, disabled and unsupported tracks. Use the same views in 2F.

### 2F · Rehearsal on a disposable player

**Owner** — Simulator. Adapt `src/ui/admin/seasonStudio/{session,previews,panel}.ts` with the integrator. **New** `src/ui/admin/seasonStudio/previewPlayer.ts`.

- [ ] Add `tests/ui/seasonRehearsal.test.ts` (new) with ports that fail on real inventory, cloud, payment, publication, analytics, profile, preference or reward writes. Allow authenticated reads of the selected private assets. Assert cleanup on logout, cancellation and stale requests.
- [ ] Run the actual presenters with an isolated in-memory player, controlled UTC clock and seeded wheel. Offer first activity, missed days, late join, Cup only, 3/5, 5/5, last day, expiry and premium preview. Include banner, Home, pass, quests, wheel, reveal, Collection, standings and a reset control.
- [ ] Label the preview persistently. Return to the originating issue after preview. Generate a read-only readiness review against the exact draft and referenced versions. Changing either invalidates that review.

**Integration exit** — Rehearse two successive editions with the same driver. Compare real game and simulator output under identical inputs. Demonstrate no leaked assets, corrupted Winter data, accidental grants or player preference changes. Produce a release manifest fixture and its invalid variants for wave 3.

## Wave 3 · Publish and operate

### 3A · Schedule once and launch unattended

**Owner** — Release services. **New** `apps/api/src/admin/seasons/{releaseCommands,releaseStore}.ts`, `apps/api/src/seasons/{releaseResolver,releaseRecovery}.ts` and `src/ui/admin/seasonStudio/releaseReview.ts`. Register routes and timers through the integrator.

- [ ] Add `apps/api/tests/admin/seasonRelease.test.ts` and `tests/ui/seasonReleaseReview.test.ts` (new). Race two schedules, cancel against launch, replace a referenced draft, simulate clock skew, skip the timer, lose a response after commit and restart at each durable step. Assert no private bytes or incomplete revisions are exposed.
- [ ] Review exact dates, asset versions, welcome, enabled levels, championship, media, audience, capabilities and warnings. Offer a single explicit Schedule or Publish action. Pass the expected draft, calendar and asset revisions with a stable operation ID. Reject stale reviews before committing. The same server validation governs immediate release.
- [ ] Adapt the protected release policy in `apps/api/src/cups/cupPublicationRelease.ts`. Require promoted and enforced GitHub APK and EXE builds and the independent Play minimum for a released Play channel. Pin capabilities to the approved manifest. Reject a changed or uncertified policy at commit. Prevent later incompatible promotion or rollback while a release depends on it. Demonstrate HTTP 426 for old authenticated gameplay builds, compatible archived claims and preserved offline history. An unreleased Play channel stays closed.
- [ ] First stage and verify immutable dependencies privately. Then conditionally commit the authorized manifest, calendar reservation and audit metadata in a single scheduling partition. Guarantee overlap exclusion across season IDs. A second edit creates a new revision. A partial stage is private and can be garbage-collected after retention checks.
- [ ] Derive visibility from the committed manifest, its cancellation history and UTC bounds on the server. At the approved start, read paths resolve the same release even if no timer has fired. Authorize public media with that same record. Bound caches by the next boundary. At expiry, stop new earnings but keep history and earned rights. Retain previously public versions required by old claims.
- [ ] Follow the [current Cup cutover protocol](../../cup-container-cutover-plan.md) on the existing Session account. For schedule, cancellation, eligibility and media checks, obtain a fresh scheduling-partition observation using `apps/api/src/infrastructure/partitionSessionFence.ts` and read the authority with its returned session token. Enforce a single write region, immutable release identities and ETag-conditional writes on the same authority. At or after the start, authorize the scheduled revision only after a fresh observation. Never use a pre-start observation to cache a future authorization. Fail closed on missing tokens. Verify cross-client behavior, latency and RU cost in staging. Cache immutable public bytes only after authorization. Never cache private responses or stale eligibility past a boundary. Test a cancellation immediately before launch on a second worker with a stale local view, a direct media request and a disabled timer. Neither the asset nor the canceled offer may appear.
- [ ] Use an idempotent timer to reconcile indexes, status, projections and recovery. Show stage, last attempt, next retry, owner action and audit history. Retry transient errors with bounded backoff. Fail closed on missing authorization. A fatal error before confirmation leaves the draft private. Never extend the previous offer by accident. Make future cancellation and forward-only corrective release explicit operations.

### 3B · Early Cup changes and standings

**Owner** — Cup operations. Adapt `apps/api/src/admin/cups/{adminCupAdvancePreview,adminCupAdvance,adminPartitionedCupAdvance,adminCupEndEdit}.ts`, `apps/api/src/cups/{cupScheduleLock,automaticCupScheduleTimer,cupPartitionSchedule,cupPartitionCalendar}.ts`, `src/ui/admin/cupAdvancePanel.ts`, `src/domain/race/seasonChampionship.ts` and `apps/api/src/cups/seasonChampionship.ts`.

- [ ] Extend `apps/api/tests/cups/cupPartitionHandoff.test.ts` and `cupPartitionCalendar.test.ts`. Add `tests/ui/seasonCalendarImpact.test.ts` (new). Cover stale approval, concurrent auto-advance, a manual end edit, lost response, old and new season boundaries, a partially completed handoff and a protected live end time.
- [ ] Follow [early advance](../../cup-early-advance.md). Show a before/after diff with lost time, affected releases, attainable days and Cups. Offer keeping approved dates, a permitted realignment or cancellation of the proposed change. Reject overlaps, impossible passes and unconfirmed shortening. Preserve published standings rosters. Validate before the irreversible step.
- [ ] Coordinate both schedule writers with the existing Cup lock and a durable operation record. Pin the expected calendar version and release reservations. On interruption, reconcile by operation ID against committed Cup state before accepting another edit. No cross-partition transaction assumption. Keep unaffected races available during recovery.
- [ ] Cover dedicated `adminCupPublication.ts`, `adminPartitionedCupReschedule.ts`, `adminPartitionedCupEnd.ts`, advance and `cupPartitionHandoff.ts` cascades as well as legacy changes. The automatic timer skips dedicated Cups. Route every calendar mutation and season reservation through the same durable lock with an operation ID and conditional version. Persist the approved change and affected tail before writing. While pending, block conflicting edits and keep the last committed season authority for readers.
- [ ] Recover using the recorded operation ID and ETag-conditional target gates. Never steal an abandoned guard, expire it, or treat a busy response as success. Follow the cutover runbook to drain API and timer writers, block conflicting actions, inspect each gate and reconcile the contiguous tail. If a prior successor start has passed, stop automatic replay and surface the calendar for manual reconciliation. Otherwise finish the missing steps, commit the reservation once and conditionally restore the verified idle tail. Preserve the committed tail. Test a paused writer resuming, a failure after predecessor commit, mid-cascade, after the season change and after acknowledgement. Prove the final dates, no duplicate handoff and safe release of the guard. This recovery applies to an interrupted calendar edit. An approved scheduled season needs no operator at launch.
- [ ] Read the fixed roster from the relevant release. Count the best three available results with 25/18/15/12/10/8/6/4/2/1 and the existing tie rules. Test fewer than three rounds, four rounds, out-of-roster credits and a post-cutoff verification accepted earlier. Never let a replacement grant count as a finish.

### 3C · Live amendments, backfill and audit

**Owner** — Entitlements and support. **New** `apps/api/src/admin/seasons/{amendment,grantRecovery}.ts` and `src/ui/admin/seasonStudio/amendment.ts`. Use the 2B grant service. Coordinate the release commit with 3A.

- [ ] Add `apps/api/tests/admin/seasonAmendment.test.ts` and `tests/ui/seasonImpact.test.ts` (new). Test A → B → C, late evidence, an original spin already redeemed, an unclaimed spin, same-item ownership, parallel workers, a deleted account, cancellation before commit and rollback. Verify visual-only edits issue no grants.
- [ ] Show impact by changed assignment, known eligible owners, outstanding claims, unknown counts and evidence cutoff. Confirm the exact amendment and policy. Revalidate at commit. Protect the original rights even when a replacement is a different kind. Keep every affected owner eligible for each applicable successor exactly once. A player who earns after the change receives the active assignment only.
- [ ] Persist a resumable amendment job. Page through original evidence with a checkpoint and also apply the amendment chain to later arrivals. Deduplicate by player, season, replacement assignment and source entitlement in the same conditional player write. If the reward is already owned, record that outcome. Preserve audit entries without recreating deleted accounts. Never edit standings or reconstruct grants from analytics.
- [ ] Show attempted, delivered, already satisfied, skipped, failed and pending counts. Retry only unfinished work. Reverting an edit creates a new forward revision. Do not reissue any prior consumable as a side effect of reverting.

### 3D · Management and diagnostics

**Owner** — Analytics. Extend `apps/api/src/admin/{seasonAnalytics,cupAnalyticsReport}.ts`, `src/ui/admin/{seasonAnalytics,dataAnalytics}.ts` and the library summary port. Update [analytics definitions](../../cup-season-analytics.md).

- [ ] Extend `apps/api/tests/admin/seasonAnalytics.test.ts` and add `tests/ui/seasonLibraryMetrics.test.ts` (new). Include empty sets, stale and absent sources, partial history, archived editions, duplicates, delayed evidence and users who completed via both sources.
- [ ] Define enrolled, average level, completion rate, verified Cup credits and unused spins from season-specific facts. Include the denominator, UTC cutoff and data freshness. Distinguish unknown from zero. Link the active summary to a season-filtered analytics view. Keep archived details on demand.
- [ ] Use bounded aggregates, idempotent projection updates, backfill checkpoints and reconciliation against sampled authoritative receipts. Do not scan all players per dashboard open. Measure cost and lag. Keep player names, private evidence and per-account diagnostics out of aggregates. A failed request alone never establishes a missing award.
- [ ] Add an operator view for schedule failures, blocked assets and interrupted amendments. Restrict actions to owners. Link each failure to the correct fix, status or retry. Make a release health runbook with cold start, delayed timer and replay drills.

## Final integration and review

Run focused suites first, then the repository gates below on the integrated branch. Use the locked dependencies and configured toolchain. These are **future implementation checks**. The planning branch changes documents only.

```sh
npm run verify:standards -- origin/main
npm run verify:ui -- origin/main
npm run test:fast -- --maxWorkers=4
npm run test:ai:matrix
npm --prefix apps/api run verify
npm install --prefix qa/dependency-graph --package-lock=false --no-audit --no-fund
node --test qa/dependency-graph/rules.test.mjs
qa/dependency-graph/node_modules/.bin/depcruise --config qa/dependency-graph/config.mjs --output-type err src apps/api/src apps/api/validation apps/admin
npm run build
npm run build:admin
npm run qa:mobile
npm run qa:mobile:production
```

- [ ] Prefer Vitest domain, API and component tests. Use the existing mobile smoke checks for navigation, real audio, safe areas and focus. Test 320px, 360px, 390px, short landscape and a real Android build. Avoid a second large browser suite.
- [ ] Run a time-controlled dress rehearsal with two devices and no admin page open. Cross Winter → successor → expiry. Include 3/5, 5/5, one verified Cup, missed days, late verification, a forced restart, a stale edit, an old client and an archived claim. Compare inventory and receipts before and after replay.
- [ ] Review deployment order. Ship tolerant readers and preserving writers first, then compatible player and admin builds. Verify permissions and recovery in staging. Only schedule the first public successor once coverage, privacy, ownership and availability pass. No new feature flag.
- [ ] Exercise rollback with real test receipts. Cancel an unreleased schedule, restore a previous compatible public definition through an audited amendment, reconcile unfinished grants and prove no earned entitlement disappears. Do not roll back to binaries that discard new fields.
- [ ] Attach test results, phone captures, failure drill outcomes and remaining risks to each integration PR. Ask for an independent review of the combined diff. Resolve blockers before merge. Keep billing and unsupported mechanics out of this rollout.
