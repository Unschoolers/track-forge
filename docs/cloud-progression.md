# Cloud progression preview

See [authentication and stable player identity](authentication-foundation.md) for the current provider boundary and future OTP roadmap. The preview notes below describe historical rollout phases.

See [cloud track storage](cloud-track-storage.md) for the separate disabled Phase 5a backup preview and future record identity contract.

The standalone Azure Functions API is in `apps/api`. No Calcul8 changes or runtime dependency. Track Forge remains offline-first and keeps the existing version 3 quest ledger unchanged. This branch does not migrate automatically, replace the garage or enable paid outfits.

## Opt-in Android preview (disabled in normal builds)
Normal builds leave VITE_TRACKFORGE_CLOUD_PREVIEW unset. Explicit Android preview builds set it to 1 and use the fixed production API URL and dedicated Google Web client ID in the native Android resource. The signed preview uses both client flags and discovers inventory availability via the authenticated /session response. Without the server's explicit inventory capability it remains auth-only and refuses inventory writes. Normal builds leave both flags off. The separate server switch TRACKFORGE_AUTH_PREVIEW_ENABLED defaults false and must be explicitly enabled for a controlled sign-in test; keep TRACKFORGE_ENABLED=false. The Android app uses the existing Calcul8 Credential Manager approach. Register io.trackforge.app and the actual signing SHA fingerprint in the existing Google Cloud project. The first preview launch presents an optional welcome with Continue with Google or Play offline. Subsequent account management is exclusively Options > Profile on Android; Home and Quests have no account controls. Web sign-in is not implemented in this slice. Default builds retain the existing offline economy.

In the inventory preview, sign in, then explicitly import the 16-color inventory and existing paint ownership once. The Track Forge backend returns the existing account for repeated imports. The local data is not erased; the preview refreshes the authenticated account snapshot on opening the panel or manual refresh, and replaces only its in-memory cloud view after a successful command. It never writes into local storage. Progress not independently verified is not migrated. Legacy local saves are unsigned, so cross-account imports cannot be proven legitimate.

Cloud quest claims use server-defined UTC periods, caps, verified progress and random colors. No race or editor event is sent as trusted proof. Server-side replay verification and production synchronization remain release blockers. The four car-specific default outfits are implicitly free forever; collectible ownership and per-car selection are persisted with the account. Only an internal verified grant boundary can add a collectible; no public grant or purchase endpoint exists.

## Verification gates
Run existing component/domain tests, Android build, configured OAuth sign-in, isolated integration tests of simultaneous migration/claim, and account switching before enabling the feature. Do not use real player data for integration tests. No calls should occur during live driving or editor rendering.

## Production-only backend (disabled)

The existing production Function App is `trackforge-api-prod` in `DefaultResourceGroup-CCAN`. Cosmos account `calcul8te` hosts `trackforge-prod` with a `players` container partitioned by `/userId`, no TTL. The Function App's system-assigned identity has the Cosmos DB Built-in Data Contributor role scoped to `/dbs/trackforge-prod`. Use a singleton CosmosClient with ManagedIdentityCredential; there is no account key fallback. Do not disable account-wide key auth: Calcul8 may still use it.

Set `TRACKFORGE_ENABLED=false` in Azure; all progression routes return the application 404 before authentication, configuration or database I/O. Normal game builds do not set `VITE_TRACKFORGE_CLOUD_PREVIEW=1`. No automatic import or save changes. A disabled deploy may be performed before Google OAuth configuration.

### Deployment

The Android WebView origin is `https://trackforge.local` (see `capacitor.config.json`). Set `TRACKFORGE_ALLOWED_ORIGINS=https://trackforge.local` in the Function App; the deployment workflow and local settings example use the same exact origin. Do not use a wildcard. Azure platform CORS must also explicitly allow `https://trackforge.local` (Function App > API > CORS); retain the existing Azure Portal origin if needed. The deployment checks this allowlist before changing app settings and fails on missing Android origin or wildcard instead of silently deploying a broken configuration. It does not modify the platform allowlist automatically. A deployment resets the auth preview flag to false; enable it only after the disabled deployment succeeds.

Create a separate user-assigned managed identity for GitHub deployment (`trackforge-github-deploy`), with the exact federated credential subject emitted by GitHub: `repo:Unschoolers@215196292/track-forge@1444844987:environment:azure-prod`, issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`. Grant Website Contributor only on the Track Forge Function App resource (not the resource group or Cosmos). In GitHub create environment `azure-prod`, restrict deployments to main, and add environment variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. These are identifiers, not secrets. No publish profile or long-lived deployment secret is needed.

Run **Deploy Track Forge API (disabled)** manually from main. It builds/tests the API, packages host.json, package manifests, all compiled dist and production dependencies, authenticates by OIDC, explicitly sets the feature off, deploys to Flex Consumption and verifies all seven player-facing routes return the expected application-level disabled response using the HTTPS app URL returned by the successful Functions deployment action, including the secure unique regional hostname. Deployment does not provision resources or enable progression. No automatic production deployment on merge; keep the manual gate until activation is reviewed. Never run this workflow as an activation procedure.

Local development can run `npm ci && npm run verify` in apps/api without any Azure credentials. `local.settings.json.example` defaults off; no local credential fallback or automatic production access. Never commit local settings. The deployment also invokes a function-key-protected read-only Cosmos metadata probe and checks unauthenticated requests are rejected. It verifies the players container and /userId partition key, not item read/write permissions. No player items are read or written. Function keys stay in the deployment job.

API uses Google's supported google-auth-library signature verification against cached public certificates, requires the exact Track Forge audience, issuer, expiry and subject. Before enabling production, complete live device sign-in and account switching, rate limiting, account deletion/export, verified activity ingestion and account-specific synchronization. Migration is one-time per account, not verifiable across accounts because legacy data is unsigned.

## Phase 3 — inventory preview and conflict handling

Keep TRACKFORGE_ENABLED=false, TRACKFORGE_AUTH_PREVIEW_ENABLED=false and TRACKFORGE_LEGACY_IMPORT_ENABLED=false in the deployed app until explicitly testing. Normal builds leave both client flags unset. Legacy imports require an additional enabled switch and an exact Google subject in TRACKFORGE_LEGACY_IMPORT_USERS (comma-separated); unsigned offline data cannot be globally deduplicated or verified. Do not allow unrestricted imports or transfer unverified cans into a monetized economy. Existing local saves are never deleted, changed, or automatically imported. Initialization uses atomic create with id progress and /userId partition; first create wins across devices, including explicit empty initialization. Later imports cannot overwrite the committed inventory.

All player queries and mutations derive the partition key from the verified token subject, never from the body. One bounded progress document embeds related inventory and cosmetic selections; all permanent entitlements remain after UTC quest rollover. Collectible IDs are stable car-prefixed identifiers, up to 128 per account in this initial model; move entitlement records to separate documents in the same partition before approaching that limit. Actual reward catalog/purchase validation is a later phase. Default artwork stays local, independent of paint or cloud entitlement.

Commands use ETag conditional replacement; claim period/reward identities prevent repeat credit, and paint/outfit commands also require the current revision so stale devices cannot overwrite newer selections. The client rejects stale account generations and older revisions; a conflict requires refreshing and explicitly retrying the desired action. No offline cloud write queue, no last-write-wins ledger upload, no polling during gameplay. Cloud UI is a separately gated preview; normal offline garage and quests remain unchanged. Main-game integration and verified offline activity reconciliation are intentionally not enabled: the server-authoritative economy must replace the local economy only after the migration policy and verified reward pipeline are approved.

## Phase 4 — verified activities and seasonal rewards (disabled)

No public activity submission or grant route is added. The server-only verifier boundary accepts a canonical, independently verified activity ID, occurrence time and quest facts; a race must include a real finish. Future race and track validators must supply the authoritative session/revision ID and bind it to the account. No client clock or client-generated proof is trusted. The current ingestion policy accepts new receipts only within the current UTC day; old exact receipts can be retried without awarding again. Delayed/offline verification needs a separate policy before release.

Each accepted activity creates a permanent receipt document in the existing players container, same /userId partition as progress. Receipt ID is SHA-256 of the authoritative activity ID; fingerprint binds timestamp and normalized facts. Cosmos transactional batch creates the receipt and conditionally replaces progress using the current ETag. Duplicate or ambiguous requests can retry the same ID; different facts under that ID fail. Receipt documents have no TTL. Monitor storage growth, and design a retention/archival policy preserving replay protection before high-volume rollout. No new container required for this foundation.

TRACKFORGE_EVENTS_ENABLED defaults false and is forced false on disabled deployment. When explicitly configured, TRACKFORGE_EVENT_CATALOG contains up to 16 server-owned event definitions: id, title, startsAt/endsAt (UTC epoch milliseconds, start inclusive/end exclusive, maximum 90 days), activity (build/finish/win/multiplayer/ghost), target (1–1000), and outfitId (car-prefixed collectible ID). Default catalog is empty; no invented production season or artwork. Use immutable, versioned event IDs and never change eligibility/rewards under a used ID. Title changes do not alter eligibility. An authenticated GET /events returns active definitions and account-specific counts only when both progression and event switches are enabled.

Verified qualifying activities increment each eligible event once. Completion atomically grants the configured permanent outfit, without a claim deadline. Expiry closes eligibility, not ownership. Existing daily/weekly quest rules still distribute server-randomized matching cans at claim time. No loot boxes, real-money purchase, automatic grants from local race exports, or changes to offline gameplay. Seasonal progress history is bounded at 128 entries per account, matching the current collectible cap; do not exceed these limits without moving history/entitlements to separate documents. Event catalog management UI, artwork, public replay verification, rate limits, and live transaction tests remain release gates.

## Controlled device authentication validation

No additional Azure environment. From main only, manually run Deploy Track Forge API (disabled) with the mandatory item lifecycle check checked. All existing progression, authentication, tracks, records, events and legacy-import flags remain false. The optional function-key-protected synthetic item probe creates a random diagnostic: UUID partition in players (not a Google subject), reads, conditionally replaces and deletes its item-probe document, then checks deletion. It never reads/writes progress or real player data. Cleanup is attempted even if create acknowledgement or a subsequent operation fails; a cleanup failure is reported with the synthetic partition identifier in protected logs. No TTL is assumed; if a process terminates before cleanup, an operator must remove any orphan diagnostic document. Never enable this diagnostic via anonymous client access; function keys stay in CI.

**Historical preview rollout (retired).** The workflow previously produced both production and authentication-only Android APKs. Each uses the same existing workflow run number/version code, io.trackforge.app application ID, original pinned signing certificate, full normal build/test gates and protected android-signing environment. The sign-in-only APK was published beside the production APK and Windows EXE as trackforge-preview.apk; production web assets disable both client flags. Preview discovers inventory availability from the verified session response; inventory stays disabled until explicitly enabled on the server. Install the preview directly over the existing app once; do not uninstall, clear storage or downgrade. Subsequent in-app updates select the installed channel's asset, with no production fallback for preview. Android checks the manifest channel, matching package and certificate, and strictly newer version before in-app installation. A manually installed newer normal signed APK restores normal behavior. The preview is publicly downloadable, not an authorization boundary. Server flags and account restrictions remain authoritative. The preview is not an activation procedure: server sign-in remains disabled until the operator explicitly approves enabling only TRACKFORGE_AUTH_PREVIEW_ENABLED. Then use the first-launch welcome or Options > Profile > Cloud account to sign in, verify and sign out. Test account switch with a second Google account. No import or inventory changes are possible while the server advertises authentication only. Disable the server authentication preview after the test. No production activation or new resources are performed by this PR.


## Controlled inventory synchronization preview

With authentication preview enabled, a verified session advertises inventoryEnabled only when TRACKFORGE_ENABLED is true. The signed preview can then read the account's inventory, explicitly initialize/import it under the existing migration policy, and refresh on opening Options > Profile or by choosing Sync cloud inventory. Mutations commit to Cosmos immediately using the existing revision checks. Another device signed in to the same Google account reads the same inventory. Never copy the cloud ledger over the offline ledger or combine balances. Normal game garage, local quest rewards, track saves and records are not yet connected to the cloud economy; verified activity ingestion and authoritative gameplay integration remain required for full sync. Google ID tokens remain memory-only. Successful interactive sign-in remembers only the verified Google subject locally. On entering Options > Profile, returning players request a fresh credential through Android Credential Manager's authorized-account automatic mode. The backend must verify the same subject before accepting inventory. A read rejected with 401 reconnects once; mutations are not automatically replayed. Sign-out clears the remembered subject and Android credential state. Offline players with no remembered account are never prompted. Android may still require account selection or explicit sign-in if automatic selection is unavailable. No credential requests are initiated during gameplay.

For controlled testing only: deploy the API disabled, verify the synthetic item lifecycle, enable authentication, then enable TRACKFORGE_ENABLED only after approval. Legacy import remains separately allowlisted and explicit. Do not enable events, tracks or records. Confirm account switching and two-device inventory refresh, stale revisions, offline safety, then disable inventory again. The welcome preference is device-local, not account data; its dismissal does not create or migrate a cloud inventory.

### Authorize a controlled legacy import

In Options > Profile, copy the verified Google account ID shown for an uninitialized inventory. In Azure Function App settings, set TRACKFORGE_LEGACY_IMPORT_USERS to that exact ID and TRACKFORGE_LEGACY_IMPORT_ENABLED=true. Keep inventory and authentication enabled for the test. Refresh cloud inventory; the Import local paints once action becomes available only when the server authorizes that account. After confirming the imported inventory persists, disable legacy import again. Never authorize by email or share a bearer token. The server still independently checks the migration flag and allowlist on every import request.


## Integrated cloud gameplay preview

The signed Android preview reads the initialized account ledger in the normal Garage, Quests and race paint renderer; Options > Profile only manages the account, migration and refresh. Opening Garage or Quests refreshes the server ledger. A remembered account is restored on returning startup; if the account is not yet verified, cloud controls stay unavailable until reconnect instead of spending from the local wallet. A verified uninitialized or auth-only account retains local gameplay until inventory initialization. With initialized cloud inventory, Garage paints and outfit selections and claims of **server-verified** quests use revision-checked API commands. Unverified race/editor activities continue to be recorded in the separate local ledger, never automatically credited to cloud; sign-out explicitly returns to the local wallet. No automatic merging, no writes during driving, no automatic replay of uncertain mutations. Full cloud quest earning still requires verified activity ingestion; collectible art/rendering, ranked record/ghost submission and live two-device testing remain separate gates. This preview is not a public production activation.


## Casual cloud progression (supersedes mandatory replay verification)

Product decision: authenticated clients may report gameplay activities. Server-side physics replay is not required for casual rewards. The server still validates event shape, caps quest progress, owns the reward catalog, and uses a transactional receipt per account/activity ID to prevent duplicate credit on retry. This is not anti-cheat or proof of human gameplay. The client persists pending events under the remembered Google subject and submits them when reconnecting or returning home; events from a previous UTC day expire rather than crediting the wrong period. Offline players without a cloud account retain the local economy. Seasonal grants reuse the existing server catalog and activity transaction. Do not label these results verified or ranked. The old internal verifier remains isolated and is not required for this flow.

Private device synchronization is an explicit opt-in in Options > Profile. Subsequent home transitions/startup synchronize tracks and, with the records flag enabled, personal score/ghost data. Content is compressed and stored as immutable per-account revisions in the existing Cosmos containers. Track IDs and race revisions are retained so scores and ghosts can be used across devices. Conflicting edits are not overwritten; the user retains their local edit and the cloud retains its version. Scores merge and faster ghosts win. Sign-out/account switching disables automatic device sync. No public competition, automatic delete propagation, shared library publication, or retention cleanup in this pass. All deployment flags remain off by default; enable tracks/records for the approved preview subject only after Cosmos provisioning and device validation.

## Production Android rollout

Normal signed Android releases now expose optional Google sign-in and discover capabilities from the production API. Web and Windows remain offline-only. The Backend workflow has no inputs; eligible main changes deploy automatically without changing the operational switch or rewriting production settings. Protected synthetic create/read/conditional-replace/delete and partition-key checks still cover all four containers; post-deploy probes verify every public route rejects missing credentials and Android CORS works. Private track/score/ghost synchronization is available to every authenticated player. The one-time local inventory import is available to uninitialized accounts; seasonal events are controlled by the event catalog. No subject allowlist is required. The diagnostic never accesses player records. A failed check fails the workflow; operators investigate or roll back rather than automatically toggling the live API.

Calcul8 sync lessons: keep an account/auth epoch guard, never interpret an empty cache as a cloud delete, checkpoint unacknowledged track uploads before sending and confirm their content hash from the server listing before continuing, do not overwrite divergent local edits, and make recovery explicit. Options > Profile > Recover missing cloud data re-reads immutable cloud versions, restores missing tracks, merges scores and faster ghosts, never uploads or overwrites existing different tracks, and does not enable automatic synchronization. Account switches invalidate pending responses. No public ranked competition or automatic delete propagation.

## Current production configuration (supersedes all earlier preview instructions)

TRACKFORGE_ENABLED is the sole manual emergency switch. Keep it true for normal production. Routine deployment never writes app settings or changes the switch; configuration drift fails before publishing. If manually disabled, authenticated routes return HTTP 503 (preflight remains available) and deployment readiness fails until an operator explicitly restores service. Obsolete preview settings are ignored. All signed-in users can use private synchronization and may explicitly import their own local paints once when initializing a new account. Existing progress cannot be overwritten by import. The server derives all ownership from verified Google identity, validates payloads and preserves revision checks and durable activity receipts. The event catalog defaults to [] and is the only seasonal configuration. Session/capability response fields remain for existing APK compatibility, not for preview feature gating. The Android preview channel is retired. Existing preview users must install a newer signed `trackforge-debug.apk` over the existing app once. Do not uninstall or clear storage. The package ID and signing certificate are unchanged. Subsequent updates use the regular APK. Storage quotas, deletion and retention remain follow-up work, not prerequisites for enabling private sync; monitor Azure consumption. Earlier sections describe historical preview milestones, not current rollout instructions.

## Compact account UI

Profile starts with one Google account row and a state-sensitive overflow menu. Connect/Disconnect are mutually exclusive. Sync appears after a failed synchronization (or as one-time Enable sync before explicit device-upload consent). Diagnostics provides a sanitized JSON export with build identity, capabilities, inventory revision, pending activity count and last attempt/result/error, plus pull-only recovery and legacy migration controls. No tokens or Google subject are included in the diagnostic report. Automatic sync remains the normal home-transition behavior; account and sync status are not inferred from a successful inventory read alone. The attempt history is in-memory for the current app process. The Profile distinguishes a scheduled follow-up after a successful sync with no queued activities from actual pending activities or a failed sync. A scheduled pass resumes at idle home when online; opening Profile does not initiate an independent refresh when the controller owns synchronization. The diagnostics JSON is collapsed by default, and exporting it preserves the current operation error.

### Production deployment defaults

Deploy Track Forge API runs automatically on main when API verification dependency paths or the deployment workflow change. Manual dispatch without inputs remains available for retries. Every deployment runs the protected four-container synthetic item lifecycle check and verifies live authentication routes and Android CORS afterward. No app-setting writes are performed on routine deployments. A failed check fails CI and requires investigation or rollback; the emergency switch is never automatically changed. Azure may still briefly recycle workers during package deployment; zero downtime is not guaranteed. The client distinguishes session/inventory 404 or 5xx/network errors from invalid credentials, keeps the last failed account route/status in memory for diagnostics, and never retries mutations automatically.


### Consolidated Backend workflow

The Backend workflow (deploy-api.yml) replaces the separate Verify Track Forge API and Deploy Track Forge API entries. PRs verify and package without Azure access; eligible main changes automatically deploy, check all four Cosmos containers and verify production readiness. Manual dispatch is for retries only. No activation inputs are required.


### Profile lifecycle and credential renewal

Profile reuses an accepted inventory snapshot for up to five minutes, unless the
credential is near expiry, the account is missing, or an inventory conflict
invalidated freshness. Explicit refreshes and gameplay synchronization still
contact the API; stale revisions must never be accepted. The client reads the
Google ID token's unverified expiry only as a renewal scheduling hint (two-minute
margin); the server still verifies every credential. Credential Manager renews
the remembered account before a read or controller-initiated write when needed.
Mutations rejected by the server are not replayed automatically. No refresh token
or credential is persisted. The Profile listens to controller synchronization
state independently of modal rendering, preserving unsaved name edits and
removing the subscription when Options closes. Diagnostics include credential
expiry and last credential/inventory read timings, without token contents.
Native background/resume does not itself start a full synchronization; existing
home-transition and explicit backup policies remain unchanged.


### Startup account and deferred library sync

The five-second title-screen deadline covers only account restoration and the
authoritative inventory read, not quest queue flush or tracks/records/ghosts.
When the player taps Start, a one-time automatic follow-up flushes queued
activities and performs the existing consent-gated library sync at home.
The follow-up waits for an outstanding startup attempt to settle and for an
unobstructed home screen; if the app starts offline it is requested when online
and foregrounded. A recent verified account snapshot avoids repeating the
inventory request immediately after startup. A failed account startup attempt
is retried once through the normal sync path. Normal home transitions and
explicit recovery remain available for later failures; no tight retry loop or
OS background worker is introduced. Existing immutable item acknowledgements,
per-item checkpoints, account isolation and conflict preservation remain intact.
Diagnostics report the pending follow-up and elapsed account, quest, track,
record and ghost phases for the latest attempt. The title remains usable offline.


### Prompt-free navigation and account error recovery

Credential Manager's automatic mode can show native UI; it is not a silent
OAuth refresh-token flow. Keep valid ID tokens until their actual expiry.
Gameplay and Profile navigation never requests credentials, even after 401.
An automatic restore is allowed at startup or an unobstructed home sync;
if Google cancels or rejects it, require the explicit Profile Reconnect action
instead of repeatedly opening the picker. A startup abort does not open a
second native credential picker while the original request is pending.
Reconnect verifies the remembered subject and preserves backup consent.
Disconnect/Forget remain explicit account-switch mechanisms. Inventory writes
are not replayed after failure. Successful account and quest phases clear only
the corresponding earlier error, retaining unresolved personal-library errors.
Diagnostics include the failed phase. No new token persistence or API changes.


## Online-only paint economy (ledger phase 1)

Racing, tracks, editor and performance builds remain available offline. Reward
missions, paint balances, collection, outfit selections and paint purchases
require an online account with initialized cloud progress. The game no longer
uses the local QuestService to earn or spend. Existing local saves are not
deleted, but new unsigned offline wallet imports are rejected by the API.
Existing cloud balances and ownership are preserved. An existing account's
first economy access creates a single opening-balance receipt and ledger
sequence atomically with its progress document, without changing its revision.
New initialized accounts receive the same zero opening balance. Imported
balances retain their legacy provenance. Historical individual transactions
cannot be reconstructed.

Every subsequent currency change appends one per-color receipt and updates
the materialized balance with an ETag-protected Cosmos transactional batch in
the existing players /userId partition. A quest receipt is keyed by period,
period ID and reward, so retrying an acknowledged claim never rerolls it.
Paid unlocks use permanent car/color identities; free equip changes have no
currency transaction. No receipt TTL. Unknown commit outcomes must be retried
by stable identity, not guessed. No new Azure resource is required. Existing
casual activity inputs are still client-reported, not independent proof of
racing; ledger integrity is not anti-cheat. Previously released offline APKs
can still display their device-local economy but cannot import that wallet.

Rollout: deploy this API before the compatible game release. Old backend
binaries must not be reintroduced after the ledger becomes authoritative;
rollback requires disabling currency writes and reconciling the projection.


### Paint history and committed reward receipts (phase 2)

GET /trackforge/paint-history is authenticated, account-scoped and returns
at most 25 transactions in descending sequence order; nextBefore is an exclusive
keyset cursor. No player identifiers are returned. Claims return their committed
receipt alongside the current materialized inventory, including retries of
the same claim. The reveal uses exact per-color deltas, never a difference
between potentially concurrent inventory snapshots. Missing receipts are
reported rather than guessed. Garage > Appearance > History (also accessible from My paints) loads
only on demand, supports older pages and cancels on close/network loss.


### Economy analytics and reconciliation (phase 3)

Operator-only Azure Function-key routes (keys never shipped to clients):
- GET /trackforge/diagnostics/paint-economy?from=<UTC milliseconds>&to=<UTC milliseconds>&cursor=<optional continuation>
  returns additive metrics for at most 100 transactions per page within a
  maximum 31-day window, plus Cosmos request charge. Follow the cursor until
  absent; sum raw earned/spent/expected400 and counts across pages, then divide
  expected400 by 400. Actual drop rate = earned[color] / total earned.
  Expectations account for each claim's featured car and daily/weekly policy.
  Opening balances (including legacy imports) are not earnings. This deliberate
  cross-partition analytics query is operator-triggered, never a startup task.
- GET /trackforge/diagnostics/paint-wallet?userId=<verified subject> captures
  one projection and replays immutable entries backwards, up to 1000 rows.
  It detects missing sequences, historical overdrafts, wrong credit amounts,
  weekly colors, incorrect purchase prices and balance mismatches. It returns
  the reconstructed balance and mean elapsed time from ledger opening to paid
  unlock only when the relevant audit is complete and reconciled. No player
  identity or token is returned. An incomplete audit is not a successful audit.

There is no automatic adjustment or repair: a mismatch requires investigation,
preserving the original entries. The operator can use the reconstructed
projection for reviewed repair. A large wallet requires an offline paginated
full audit. Global analytics reports additive page statistics, not a global
average unlock age; aggregate per-account reconciled unlock-age samples weighted
by purchase count if needed. No probabilistic drop variation is called cheating.
Version 1 economic rules are historical: introduce a new economy version
and retain the old rules when changing drop tables or unlock prices.

Online-only cutover: activity submissions require `economyProtocol: 1`. Previous builds must update to earn missions. The new pending activity namespace excludes pre-cutover events; old queue data is left untouched. This protocol gate is a compatibility boundary, not proof of online gameplay or anti-cheat.

## Connect once, synchronize by default

Overlapping inventory reads share one in-flight GET within the current account and rehearsal. Each caller can cancel independently. The transport is cancelled when the last caller leaves. Completion or failure clears the shared read. Explicit refreshes after completion still go to the server. Account changes and the start and end of authenticated writes prevent a later refresh from joining an older read. Existing generation and revision checks still decide whether a response may update state.

Interactive Google connection from the welcome screen or Options > Profile also enables private device synchronization when the verified account supports it. The connection UI discloses which private library data is synchronized before the user connects. Consent is persisted against the verified account before queuing the Phase 3 coordinator; library work waits until idle home, so no second Enable sync confirmation is needed. Returning users who silently restore or explicitly reconnect the same remembered subject keep their existing setting, including an explicit opt-out. Existing installations without stored consent are not silently opted in on upgrade (the old preference cannot distinguish an explicit disable from never enabling); they can use Enable sync once or disconnect and explicitly connect again. Disable automatic sync remains available in Diagnostics. No public publishing, inventory import, account merging, or backend configuration change.

### First cloud save

Registered accounts retry a transient Cosmos create failure with the same proposed progress document, including the starting inventory and `firstSyncedAt`. The shared policy allows up to three attempts and five seconds of total retry delay. If Cosmos already committed the create, the next attempt conflicts and the API reads the winning document. It never overwrites an existing save. Guest initialization still uses the transaction that checks guest activity.

## Reward integrity (all three phases)

### Player contract
Earned means accepted server-side eligibility, not just a UI animation. Current quest progress and seasonal completion are already durable in the player partition; claimed quest paint transactions and seasonal activity receipts remain authoritative. Before any mutation rolls over quest periods, completed unclaimed rewards are copied to permanent entitlement documents. Reconciliation grants these expired claims automatically, preserving the original period's drop rates. Current-period quests retain explicit redemption and the existing paint receipt IDs. Weekly Cup participation rewards are retired. Podium cosmetics require a published solo weekly result and closed-board settlement. No anti-cheat or arbitrary client-directed grants are introduced.

### Persistence and delivery
The existing players container uses /userId. New documents have kind reward-entitlement, schemaVersion 1, deterministic id reward:cup:<week> or reward:quest:<period>:<periodId>:<reward>, a server-derived award specification, recorded time, pending/granted status, attempt count, last attempt and bounded failure category. They and the new outfit grant receipts have ttl -1. Delivery is idempotent: the immutable grant receipt and ETag-protected inventory projection commit in a Cosmos transactional batch. Paint grants reuse the existing paint:quest:* receipts and exact deltas. A separate status projection may temporarily remain pending after a successful grant; retry reads the receipt and repairs the status, never grants again. Recovered paint entries keep actual delivery time and historical earnedAt (last instant of the original period, not an invented exact completion time); audit uses earnedAt for the source period and featured-car distribution. All write paths that can reset quest progress first preserve earned expired claims. Existing seasonal completion remains atomic with inventory and activity receipts; new completion history additionally retains its server-selected outfit ID for auditing.

### Recovery and diagnostics
The authenticated POST rewards route validates legacy participation submissions and acknowledges their retirement without creating entitlements. New weekly solo publications register private podium candidates, and closed weekly standings determine cosmetic eligibility. Each settlement uses one partition aggregate to read entrant count and strictly-faster count together, including withdrawn results. Ties share rank. This replaces two aggregate reads with one coherent query and writes no standings copies; per-player rank aggregation remains required because account deletion removes that player's published Cup record. The prior participation records remain stored for audit but are excluded from delivery and equipment. Public results cannot be submitted to closed boards. Authentication, account epochs and cancellation boundaries remain authoritative. Existing online quest activity eligibility/cutoff is unchanged; unaccepted past-day activities and deleted/uninstalled local storage cannot be reconstructed. There is no backfill for already-discarded historical quest progress.

POST rewards/reconcile runs during existing cloud follow-up/sync, independently of private-library sync consent, only after inventory exists. At most 25 pending quest entitlements and 25 closed solo podium candidates are attempted; quest entitlements are processed in least-recently-attempted order; transient failures are recorded and retried by the existing coordinator. The queue is not cleared before durable server acceptance. No polling during races, no timer trigger, queue service, new container or feature flag. Confirm default indexing includes recordedAt and lastAttemptAt. Profile diagnostics show device queue, pending server count (bounded), recent grants and failures, including after restart; an inventory refresh follows a changed server revision. The function-key-only GET diagnostics/rewards?userId=... verifies recent grant receipts and outfit ownership, never adjusts inventory from an audit result. A sample over 25 is explicitly incomplete. Existing paint-wallet and paint-economy audits remain the source of complete paint accounting. Historical seasonal events without a recorded outfit ID are not retroactively inferred. This is not a global exhaustive audit or a push notification system.

### Reconciliation latency

After podium settlement and quest entitlement delivery finish, the inventory
point read, recent-entitlement query and pending-entitlement query run
concurrently within the authenticated player's partition. Grant writes,
receipt verification and quest rollover preservation remain ordered. Do not
skip reconciliation merely because the local inventory revision is unchanged:
newly closed Cups and rewards earned on another device are server-side facts.

Successful reconciliation responses expose fixed integer-millisecond
Server-Timing metrics for authentication, podium settlement, quest entitlement
reconciliation (including the integrity read) and total handler time. The
client includes only these allowlisted numbers in its bounded transport
diagnostics. Missing headers on older APIs are valid; no identifiers or raw
headers are exported. The warm Android build 3665.1 baseline is 749 ms for
reconciliation; compare repeated warm requests with the new metrics before
making further query or caching changes. No persisted schema or grant contract
changes.

### Regression coverage
Repository tests cover duplicate/out-of-order delivery, missing inventory, lost status projection, rollover, original-period paint audit and account isolation. Route tests cover server-derived identities, closed weeks, private submission and public withdrawal. Device outbox tests cover lost acknowledgement, restart, storage failure and account switch. Backend readiness probes include the new authenticated routes. Deploy API before updated Android client; no production setting changes.

## Unique account player names

A connected player's explicit name save reserves the case-insensitive Unicode-normalized nickname in Cosmos DB before changing device preferences. The reserved registry partition in the existing players container contains a name document and account document, created/replaced/deleted together in one conditional transactional batch. No read-before-write uniqueness race, new container, or cross-partition scan is required. Renames release the previous name. The fixed partition is intentional for this low-volume registry; revisit before high-scale usage. Guest nicknames remain local and unreserved until a connected name save or first Cup publication. Older clients publishing a Cup use the current account name or claim an available name once; they cannot rename through publication. Existing historical leaderboard labels are snapshots and are not retroactively rewritten; pre-registry duplicates require separate migration and owner verification. Existing accounts claim names first-come on connected save/publication. If registration succeeds but local persistence fails, retrying is idempotent.

## Paint conversion in My Paints

Tap an unlocked paint with at least 10 spare cans. Use the slider or the − and + buttons to choose whole lots of 10. Max selects all complete lots and leaves the remainder in the source color. The preview shows the cost, the next color and the remaining cans. Select Convert and confirm once for the whole exchange. With 67 spare cans, Max spends 60 and adds 6 cans of the next rarity within the same car palette. The target can still be locked. Super rare paints have no higher tier. Ownership and equipped cosmetics stay unchanged.

`POST /trackforge/paint-convert` takes `car`, `color`, `expectedRevision`, the total `expectedCost` and an optional positive integer `batches` (default 1). The server checks that the total equals 10 × batches. An older server rejects a multi-lot request because its total exceeds the single-lot cost. The cloud wallet applies the entire exchange in one partition transaction. A stale or unaffordable request spends nothing. Retrying an identical request returns the original receipt. The client checks its identity and amounts before updating the balance. Rehearsals use the same exchange rules in their isolated wallet.

Receipt schema version 1 keeps three distinct identities. Historical `convert:` receipts represent 100 for 1. Single-lot `convert-v2:` receipts represent 10 for 1. A multi-lot receipt uses `convert-v3:<car>:<color>:<revision>:<batches>` and must match both deltas exactly. The audit excludes conversions from quest drops and unlocks. Deploy the API before the client. Older clients can still submit one lot but cannot read histories containing multi-lot entries. Keep all three receipt readers on rollback. No migration is needed.

### EconomyDaily projection

Before deploying, provision an empty `analytics` container in the API database
with partition key `/projection`, TTL off or on without a default and API managed identity data
read/write access. Keep the existing players feed readable by that identity.
No connection string, trigger lease container or player write changes are required.

#### Analytics indexing and RU monitoring

The `analytics` container stores materialized reports, checkpoints and immutable
deduplication markers. Apply the [analytics-only indexing policy](analytics-indexing-policy.json)
to that container: automatic, consistent indexing with `/projection/?` as the
only explicitly included path and the root excluded. Cosmos automatically
indexes the system properties `id` and `_ts` in consistent mode; explicitly
including `/id/?` is rejected by the service. The economy/activity
date-range query in `apps/api/src/admin/analyticsReport.ts` and the billing
window query in `apps/api/src/billing/projection.ts` filter only on document ID
within an explicit projection partition. Selected totals, timestamps and nested
arrays are returned, not filtered or sorted; the other analytics reports use
point reads. Revisit the policy and query tests if adding any new filter,
sort, join or aggregate over analytics document fields.

**Operator rollout (no automatic apply):**

1. In the Azure portal, select Cosmos account `calcul8te` → Data Explorer →
   database `trackforge-prod` → container `analytics` → Settings → Indexing Policy.
   Verify the partition key is `/projection`, and copy the complete existing
   indexing policy for rollback. Do not change throughput, TTL, backup,
   partition key or any other container/account settings. In particular do not
   apply this policy to Calcul8, `players`, `cups` or the other game containers.
   If the existing policy is not the default or has extra indexes, review
   those consumers before replacing it.
2. Record a comparable baseline of total RUs, request count and write latency
   for the analytics container, broken down by operation, day and hour.
   Record read RU/query metrics and results for economy/activity (1, 7, 30
   days), billing, Shop Stock, driving, season and Cup reports, including their
   freshness. Use existing read-only reports; never reset a checkpoint or
   write synthetic data into live projections.
3. Paste the reviewed JSON in Indexing Policy and save **only** that
   container's policy. Monitor the indexing transformation and timer errors.
   Wait for completion before comparing query results and RU. Read the
   policy back and confirm the partition key path and root exclusion.
4. Repeat the same report queries and compare like-for-like read/write RU
   and latency, accounting for workload changes. Verify projection catch-up
   and no new errors. Evaluate daily use over several comparable days; no
   percentage or currency savings are assumed in advance.
5. If report correctness, query cost or freshness regresses, restore the
   saved policy, monitor its transformation to completion, and revalidate.
   The policy changes indexing only, not documents or projection identities.

References: [Cosmos DB indexing policies](https://learn.microsoft.com/en-us/azure/cosmos-db/indexing-policies)
and [manage indexing policy](https://learn.microsoft.com/en-us/azure/cosmos-db/nosql/how-to-manage-indexing-policy).

`trackForgeProjectEconomyDaily` pulls the players change feed hourly at minute 05 UTC,
up to ten pages per invocation (40 changes requested per page), starting at the beginning of
retained history. This includes unrelated player changes in the read cost.
Monitor timer failures and lag during backfill. Invalid receipts stop that
page for investigation. The immutable ledger is required. Editing a receipt
in place would deliver it again. Account removal does not subtract historical
anonymous counts. A rebuild cannot recover deleted receipts.

The single `economy-daily-v1` partition holds one document per UTC delivery
day and a checkpoint. A conditional checkpoint write and all affected days
commit together. Never reset the checkpoint alone. For a rebuild, use a
fresh versioned partition and validate against retained receipts before cutover.

Use a function key with `GET /api/trackforge/diagnostics/economy-daily?date=2026-12-01`.
The endpoint reads the checkpoint and day directly. A null `caughtUpAt` means
initial replay is incomplete. Otherwise it is the last time the feed was
observed drained, in Unix milliseconds. Treat stale results as provisional.
Compare quest totals against all pages of paint-economy for the same UTC day.
The broader grant denominator includes gifts, driver levels and live events.
Purchases and conversions are separate, imports are excluded. Sum counts
before computing multi-day percentages. Daily buckets cannot resolve partial
days at cup boundaries or reconstruct historical guild membership.

The current Shop Stock sweep runs hourly at minute 20 UTC, retaining its
five-page budget (128 requested profiles per page), pending cursor and last
complete snapshot. An hourly tick is not a guarantee of a complete sweep;
backlog or a large player population can make reports older. The owner
analytics dashboard flags hourly economy, activity, stock and Cup reports
as delayed after 75 minutes. Monitor `caughtUpAt`, the stock snapshot window
and timer failures; restore a shorter cadence if lag builds persistently.
No change to authoritative receipts, underlying player writes or checkpoints.

### ActivityDaily projection

The separate hourly timer `trackForgeProjectActivityDaily` (minute 10 UTC) uses the same
players feed and analytics store with its own `activity-daily-v2` partition
and atomic checkpoint, with up to ten pages requested at 80 changes per page.
Each projection incurs its own feed reads. No new
container, player request or client update is required. The economy checkpoint
and storage format are unchanged.

Activity receipts now include a small classification alongside the unchanged
fingerprint. The UTC occurrence date determines the bucket. Only synced quest
activities are covered. Race finishes with no car are counted as unknown.
Standalone win notifications do not count as finishes. Older receipts without
classification are compared against the original receipt writer’s canonical
race formats at the stored timestamp. Exact matches restore finishes and
win-only notifications. A missing car stays unknown. All other receipts,
including historical builds, stay unclassified. The v2 partition starts from
retained history automatically. Leave activity-daily-v1 and its checkpoint
untouched. The economy projection does not replay.

### Native guest recovery storage

Android stores the guest recovery credential in a dedicated encrypted,
no-backup AtomicFile using a separate Android Keystore key. A process-wide
monitor and a file lock serialize create-if-absent across callers and app
processes; a failed write is rolled back and an existing credential is never
replaced. Explicit forget can clear only an exact matching credential under the
same lock; failed comparisons leave it untouched. This slot is independent of the Google device session. Browser and
Windows guest recovery remain unavailable because their existing stores do not
provide the required atomic secure create operation. Uninstalling the app
removes the Android credential; it cannot be recovered from Android backup.

## Wheeligans Shop transactions

The shop requires a live authenticated account with initialized progress, including guest accounts. The public offer feed is `GET /api/trackforge/shop`. Checkout and equipment changes use `POST /api/trackforge/shop/operations` with a stable operation ID and the expected account revision. Sales and purchases also carry the exact confirmed paint lines and current offer revision and rate. Checkout includes the confirmed price and car-specific listing key. The server recomputes the result and returns a conflict when the terms or account have changed.

The player partition owns the shop wallet and receipts. The ETag-protected batch commits the new wallet, the immutable shop receipt, and any linked paint debit alongside the guest activity fence. Paint inventory and shop coins keep independent totals. The first successful sale can establish the paint ledger opening in the same batch. The existing player erasure process clears these records.

The client saves one confirmed pending request per account before POST. On recovery it checks `GET /api/trackforge/shop/operations/{operationId}` and uses the returned receipt when present. A missing receipt allows the same confirmed command to be resubmitted with its original operation ID. A confirmed conflict clears that request and requires a fresh quote and confirmation. Account changes and rehearsals block replay. The client refreshes the live account snapshot after successful checkout. Updated history clients opt in to sale receipts using `paint-history?v=2`.

Light trails are a permanent, per-car cosmetic, initially 200 coins for each
of the four cars. They use the same earned-color palette and equipment/receipt
transactions as other effects. The existing persisted 24-listing and legacy
8-listing catalog configurations retain their terms when the four editable
trail listings are added. New clients advertise expanded Shop protocol 2
(`X-TrackForge-Shop: 2`); the legacy response omits the trail listings, ownership
and equipment slot without modifying storage. Legacy equip commands retain
the invisible slot, so alternating between an updated client and an older
APK cannot unequip a purchased trail. Existing coin balances are unchanged.
