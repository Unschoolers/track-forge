# Solo moderation dashboard

One owner, two public-content surfaces. No mail provider, timer, extra database, automatic punishment or paid moderation service. The dashboard refreshes on opening and returning to its tab; use Refresh on demand. A closed dashboard cannot notify you. Check once daily (including weekends); keep a phone bookmark. Add push notifications separately only if needed.

## Triage
Distinct reporting accounts per exact content revision, or explicitly reported creator identity across surfaces. Ten distinct accounts in a rolling 24h or twenty in seven days moves a case into Review. Harassment/threats, sexual and privacy categories are urgent from the first report. Other pending reports are due after 48h so low-volume reports are not ignored. These categories express allegations, not confirmed violations. Monitoring can be expanded. Decisions are manual and grouped, with existing revision guards, retryable actions, and no score/rank changes. Reports displays 50 cases per page after sorting urgent cases first, then cases due for review, then monitoring cases. Within each priority, the oldest cases come first. **Show monitoring** includes the lower-priority cases. The needs-review and pending totals cover the full queue. The list reads projected pending metadata through explicit storage pages and groups the full result, so a case crossing a storage page boundary remains one case. The scan still reads all projected pending report metadata. Each case also carries an additive lookup descriptor built from existing indexed report fields; the dashboard submits it with the existing `caseId` for one scoped query on inspect and decisions. Content lookups include all reports sharing the board, track and revision, including legacy creator reports. The API verifies the resulting group still has that case ID. Title reads cover the displayed page, are capped at five concurrent operations and are cached by report target during a list request. Cup title reads project only the title and revision fields, not ghost payloads. This adds no report schema or Cosmos index. Older clients that send only `caseId` retain the prior full-queue lookup path.

## One-time setup (operator)
1. Merge moderation PR #604, then the dashboard PR. Keep the existing function-key route for secure terminal fallback.
2. Create a dedicated Google Web OAuth client with authorized JavaScript origin `https://unschoolers.github.io`. Configure its public client ID in Azure `TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID` and GitHub repository variable of the same name. Restrict the Azure setting `TRACKFORGE_ADMIN_GOOGLE_SUB` to the verified immutable numeric Google subject of your own account; obtain it locally from your verified identity, never paste tokens or credentials into chat or GitHub. Without these settings, admin access is denied. Enrollment verifies the Google signature, audience, issuer, expiry and subject; subsequent requests verify a short-lived server session against the current configured owner and audience. Legacy admin clients can still present verified Google credentials during rollout. Google credentials are never persisted.
3. Add the exact Pages origin to **Azure Function App platform CORS**; do not add a wildcard or change the existing game-origin allowlist. The admin route separately allows only the Pages origin. Add repository variable `TRACKFORGE_ADMIN_API_URL` with the HTTPS API origin (no path or trailing slash). The URL and OAuth client ID are public build configuration, not secrets.
4. Enable GitHub Pages using GitHub Actions as the source, verify no existing Pages site would be replaced, and run the Admin dashboard workflow on main. It deploys only when both repository variables are set. Open the workflow's deployed URL.
5. Verify non-owner denial and owner access, synthetic reports on both surfaces, stale revisions, inspection, group dismissal/hide/suspend and the fallback unsuspend command. Verify the actual browser sign-in on Pages, including mobile. No API keys in browser code. Public pages contain code only; all report data comes from authorized HTTPS responses.
6. If necessary, remove the admin Google subject setting to disable dashboard access. The original function-key review path remains available.

Expand **Suspended creators** in Reports to browse the registry. Compare the creator reference shown on a case with the reference in the registry, then choose **Reverse suspension** and confirm the same creator. A changed suspension requires a fresh review of the registry. Individually hidden tracks and Cup results stay hidden. The terminal operator route remains available. Track review displays a route preview and lets you save the exact signed track for in-game inspection. Cup review displays the name, time and replay traces. These are inspection aids, not proof of a violation.

## Action History (owner-only)

Open **Action History** to review recent owner changes in reverse chronological order. Search words in the action, category or workspace, or filter by **Publication**, **Gift**, **Moderation** or **Configuration**. Dates display in local time and expand to show UTC.

Coverage includes announcements, Arcade rotations, content and racer publication, Cup and season publication and selected settings, gift issue and revocation, completed moderation decisions and suspension reversals, shop terms and account-creation limits. Entries contain the action type and time, and the dashboard supplies the workspace label from a fixed list. Search covers those labels. Recipient and creator identifiers, report details, titles, messages, notes and credentials stay in their original systems.

The API stores history in a dedicated inbox partition with a 90-day TTL. Each entry is written after the underlying mutation succeeds, and repeat acknowledgements reuse the same history identity where the mutation exposes a durable receipt. Case decisions appear after all reports in the group finish processing. If the history write fails after retries, the dashboard still acknowledges the underlying success and the API logs the history failure. Coverage starts at deployment, with gaps for earlier actions, read-only operations, previews, drafts, push notification changes, automatic jobs and terminal moderation.

## Payments (owner-only)

Open **Operations → Analytics → Payments** for gross sales by currency, purchased coins, Premium conversion and outstanding deliveries. Search by player ID or #reference. Only retry failed verification, delivery or Play finalization. Refunds and disputes require manual review. See the [billing runbook](billing.md) for status definitions, reporting delays and sandbox setup.

## Shop Studio (owner-only)

Open **Shop Studio** from the **Live events** group under More. **Base prices** shows one row per upgrade. Enter a price to set it for all car colors in the draft, including unpublished listings. **Mixed** shows the individual prices. They stay separate until you enter a shared price for that upgrade.

Tap an upgrade and choose a color to preview the car, adjust its individual price or change its published and featured status. You can set a shared price first and then adjust one color. A shared edit leaves each car’s schedule, sale and visibility intact. **Coins per eligible SR can** applies to the whole shop.

Use **Schedule and sale** for optional listing and sale windows. Supply both UTC dates for each window. The opening time is inclusive and the closing time is exclusive. A sale price must be a whole number of coins below the base price. Set **Preview time (UTC)** to check the draft at a specific time or leave it blank to preview now. Neon uses a sample Gold swatch.

**Publish changes** checks the entire draft and brings an invalid listing back into view. Review the confirmation before publishing. The server creates a revision and records the owner, time and changes in **Publication history**. If another browser publishes first, the conflicting draft remains visible until you discard it and load the live terms. **Discard draft** reloads all listings and the exchange rate.

A fresh configuration offers seven unlocks on each of four cars. Existing listings retain their prices and publication states. Review additional listings before publishing them. Unpublishing stops new purchases and preserves existing purchases. The game refreshes terms on opening, resuming, reconnecting and at offer boundaries. An active storefront also checks for operator changes once per minute. Checkout verifies current terms on the server.

## Season Studio (owner-only)

Open **Season Studio** from the **Live events** group under More. **Cup schedule**, **Editor** and **Simulator** are the three top-level tabs. Cup schedule opens first. The banner shows local pass dates and the number of results that count. Each championship week uses its registered Cup ID, even when a race moves. Tap a week to open that exact entry in Cup Studio. The owner calendar covers the current Cup and seven future Cups. Earlier weeks and weeks beyond the calendar have no race details here.

**Editor** opens the season library. Choose **New season** for an empty definition or **Duplicate** to copy the theme and spin layout while clearing collectibles and replacing the previous dates with a suggested window. Select consecutive Cup windows, set the title and theme, and configure the welcome collectible and 20 levels. Enable Advanced to edit the second lane. Save a private draft before publishing the exact revision. The calendar guard checks effective dates, Cup membership, overlap and reachable levels. Publish or cancel at least five minutes before opening. Winter Legends dates and rewards remain read-only. Card placement is shared with Winter and uses the existing framing controls.

**Home music and startup image** are available in Editor for saved drafts, scheduled seasons and live seasons, including Winter Legends. Preview the standard soundtrack or Turbo Arpeggio (Remix) and tap **Save music**. New songs ship with the game. Switching between installed tracks requires no release.

For the startup promotion and the cropped pass banner, publish a landscape image in **Content Studio → Backgrounds**. Open **Season Pass startup image**, select the published revision and tap **Save image**. Keep important details near the center and preview both views in Simulator. Choose **Season default** to restore the theme artwork. Neither control republishes a season or resets player dismissal preferences. The startup artwork is pinned as the free seasonal welcome background on the first eligible account sync; later poster changes do not change that collectible. Published Content Studio backgrounds are also available in the reward picker for individual Free and Advanced pass slots.

**Simulator** rehearses the selected season locally. Winter Legends starts on December 21, 2026 UTC with an empty pass. Simulation works outside the live season. Switching views preserves the rehearsal.

- **Preview banner** opens the player promotion, including its opt-out and link to Forge Pass. The label tracks whether it would appear on Home. After expiry the button replays the last day.
- **Progress** lets you finish individual daily quests, redeem simulated quest rewards, skip dates or complete days. Both tracks advance once per UTC date after any four of the seven daily quests, and **Complete Weekly Cup** adds one simulated level per preview Cup. Any five daily quests unlock the separate paint bonus. Use **Load scenario** to start fresh at any of the 20 milestones. The last-day and season-ended options keep your progress and earned spins.
- **Games** runs Paint Wheel. Practice with normal odds or choose a rarity. Practice never spends a pass spin. Use a pass spin to check the award and its receipt in the preview inventory.
- **Rewards** shows the selected season’s collectibles, matching avatars and unlock levels. Open the pass to review both tracks. Use **Editor** on Winter Legends to change shared artwork.

Choose Regular to inspect the blue path and locked Advanced lane, or Advanced for the gold path and both lanes. Studio uses local simulated progress and the same wheel and receipt views as the game. Changing this selector never alters player entitlements. Both lanes remain included in Winter Legends.

The simulation stays in memory as you switch admin panels. Reset, reload or sign out to clear it. Preview actions never grant items, publish content, update promotion preferences on a device or contact a player account.

In **Editor**, choose **Season background** to set the shared Winter default or tap a card to place its driver. Drag or use the arrow keys to position the driver and pinch or use the zoom controls to resize it. **Use season default** clears a background override. **Publish for everyone** requires confirmation.

Card placement publication is an explicit owner action and is independent of Home’s device-local racer placement. The editor loads the current published revision, retains unsaved changes on failure and asks before discarding them on Cancel or Reload. Publication checks the expected revision and storage ETag to prevent overwriting concurrent edits. After a conflict, reload and reapply the intended change. The public read caches for 30 seconds and shares concurrent requests. The game and admin append `?scenes=1` to read backgrounds and placement together. Older clients receive framing alone and preserve background choices when publishing placement. Clients fall back to the bundled artwork on a failed read. Deploy the API before the client and dashboard so the public and owner routes are available. No player data or reward ownership is modified.

## Content Studio (owner-only)

Content Studio provides owner-only authoring and previews for racers, vehicle skins, reactions, toppers and card backgrounds. Use **Backgrounds** to upload or review both crops, then publish the exact revision for both card editors. Cup Studio supports published racer rewards and published vehicle skins for the featured car. Reactions and toppers remain catalog-only. Previews do not grant rewards or change progression. See [Content Studio](content-studio.md) for the workflow and release boundaries.

### Mandatory seasonal and reveal contracts

Every reward definition also follows the [mandatory gifting contract](admin-gifting.md); the catalog is not grant authority.

- All new seasonal definitions implement the discriminated `SeasonalFeature<K>` contract in `src/domain/progression/seasonalFeature.ts`, with required typed production definition and preview input. Existing vehicle, card, podium avatar, weekly Cup, recurring rotation, paint boost and configured seasonal quest definitions are registered at their authoritative source. Production and preview adapters consume the authoritative definitions. Do not author a separate reward catalog.
- Adding a feature kind requires extending the typed source map and the exhaustive preview adapter map, and the visitor must compile. Tests cover registered definitions and the relevant production and preview adapters. Additional game adapters (e.g. skin artwork, grant, and race rendering) must cover every vehicle ID.
- Every card or avatar reveal uses `RewardReveal` and `createRewardReveal` (card wrapper retained for existing callers). Rarity is part of the reward's typed definition/verified rank, never an arbitrary UI color. Card and avatar rewards use identical flip, foil, pointer inspection, reduced-motion and skip behavior. Podium avatars retain their original artwork and use Legendary styling. Configured seasonal avatars have optional rarity; historical configurations without rarity remain Common. Verified completion persists presentation metadata only; no new entitlement schema or ownership rewrite. Custom event outfits currently use the existing car artwork, not new art.
- CI runs the source boundary checks across API/UI files (no new direct grant imports outside existing verified reward owners; no parallel reveal markup), exhaustive TypeScript checks, registry/reveal component tests, the scoped admin build and backend verification. The gate checks actual source boundaries and the existing exhaustive preview tests, not whether a test filename appears in the diff. Behavior-changing seasonal changes must add or update relevant assertions when existing tests do not cover the new contract; pure refactors do not require artificial test edits. No static checker can identify arbitrary unrelated gameplay code as seasonal; code review must enforce the domain boundary for a wholly new mechanic.
- The configured seasonal quest catalog is decoded by the same shared contract in API and preview, including runtime validation; environment-only changes still require operator review. Live challenge authoring uses the shared typed challenge definitions and validation. A client must contain preview assets; this is not protection against inspecting public bundled assets.

Test owner/non-owner on deployed API and game builds before acceptance. No production settings are changed by this code.

## Race Control presentation and release boundary

The standalone owner site uses the shared LiquidGlass.dev material adapter. Persistent navigation separates moderation, Content Studio and notifications; compact screens use a bottom dock and wide screens a left rail. Dense report, simulation and announcement data and reward artwork are explicitly non-optical. Content Studio previews use shared production artwork and reveal components. The announcement composer opens from history and shows a local message/gift preview; sending still requires the existing explicit confirmation.

Changes confined to `apps/admin/`, `src/ui/admin/`, and the dedicated Pages workflow are not game product changes. The frontend verification workflow remains available for required checks, but admin-only changes do not produce a new game release or select native builds or game browser QA. Changes to shared game UI, assets, domain logic or dependencies trigger relevant verification but never automatically publish game binaries. Frontend CI builds the admin bundle only for potentially relevant changes and deploys that same verified artifact on main. The independent Admin dashboard workflow is manual-only for configuration changes and recovery. The release policy also recognizes admin-only changes when checking whether a previously verified release remains current.

## Remembered admin devices

The admin dashboard enrolls a browser after dedicated Google owner verification. It keeps a non-extractable P-256 private key and session ID in IndexedDB, never a Google credential, refresh bearer or access bearer. The existing Cosmos `sessions` container (partition key `/id`, TTL enabled, managed identity access) holds a separate `admin-session` record with public key, admin subject, configured audience, absolute 30-day expiry and hashed 15-minute access tokens. Admin records deliberately do not use the game `device-session` kind, game token prefixes or player `userId` field. They are operator authentication state, not a player's game account. No game session flag or new database is required, but the existing sessions container must be provisioned.

Reopening the page signs a timestamped, single-use nonce using WebCrypto and obtains a new short-lived access token. The ETag prevents proof replay and concurrent lost updates; separate tabs can renew independently. The API validates the configured subject and audience on every request. A signed logout deletes the server session before clearing the saved browser key. Network failure does not falsely report logout. Session expiration is absolute, not extended by renewal. A temporary storage failure is surfaced; session-only sign-in remains possible without persistence. A transient restore failure leaves the remembered device intact and offers both Retry session and fresh Google owner sign-in. A successful verified fresh enrollment replaces the saved device when persistence succeeds. If saving the replacement fails, confirmed logout revokes the current session and removes the known prior local device key; the prior server session expires naturally. A device clock more than two minutes out of sync must be corrected.

No cross-origin cookies, credentialed CORS, new secret configuration or game release are required. Because GitHub Pages project sites share the `unschoolers.github.io` origin, every page served on that origin must be trusted; non-extractable keys prevent key export but cannot protect against malicious same-origin code invoking WebCrypto. Prefer a dedicated admin hostname if other untrusted sites are ever hosted there. Removing or changing the configured admin subject/client immediately rejects old sessions; do not restore an old configuration without revoking its outstanding records. Operators can remove a compromised `admin-session` document from the existing sessions container to revoke it.

Deployment verification: sign in on the real Pages site, close/reopen and reload, confirm a 15-minute renewal without another Google prompt, confirm sign-out remains signed out after reload, reject a non-owner, and verify expired/removed sessions fail. The admin API and Pages deploy independently, so the new frontend requires the new API session routes to be live. If Pages deploys first, sign-in may temporarily fail; retry after Backend deployment succeeds. Older dashboard clients retain their Google-token authentication for rollback.

## Overview and operator tools

Home puts incidents, overdue purchases, urgent reports and outstanding Cup work ahead of shortcuts. Each issue links to the relevant workspace. Failed monitoring has its own status so the owner can distinguish missing data from a quiet queue. Home and Cup Studio share the same week state. A locked configuration can still be live. Previous-week verification and finalization work links to the affected week. A draft shows its actual round count and indicates when certification has yet to be checked.

After sign-in the initial Home reads are review, Cup calendar, incident feed and a count of purchases awaiting credit for at least 15 minutes. The count-only billing read coalesces requests for one minute per API worker. Expanding **Activity, health & recent updates** loads analytics, health, drafts, Marketplace and announcements independently. The summary can be reused for one minute. Deploy the API before enabling the new Pages controls.

### Navigation and data presentation

Home leads the navigation. **Players**, **Live events**, **Content** and **Operations** group the tools. On phones use More to search, then pin up to four shortcuts on Home. Only shortcut identifiers persist as navigation preferences. Switching apps preserves the open workspace, including payment and service tabs and the selected Arcade draft. A visible return can refresh Home or Reports without accepting a pending decision. A failed Marketplace request clears the previous results and offers a retry of the requested page.

- Home uses a short [task list](https://design-system.service.gov.uk/components/task-list/) with severity, status and a destination. Reports groups evidence by case. Expand a case to inspect it before deciding.
- **Live events → Event calendar** uses a [date-grouped agenda](https://fullcalendar.io/docs/list-view) in the displayed device time zone. Filter by source and switch between upcoming milestones and the previous 30 days. Rows link to Cup, Season, Shop, Push or Arcade. Forecasts carry a label. A failed source can be retried independently. Recent events reflect records still returned by the source. Arcade provides upcoming starts only.
- Player support, Garage and Race Inspector use [expandable records](https://carbondesignsystem.com/components/data-table/usage/) so the result and vehicle stay visible while identifiers, timestamps and inventory details are available on demand. Tuning bars include the numeric allocation. Action History groups a timestamp with an operation and workspace and offers search and category filters.
- Studio reviews follow the [check answers pattern](https://design-system.service.gov.uk/patterns/check-answers/). Review price differences, rewards, dates or board impact before committing. Shared [modal dialogs](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) initially focus the safe way back, support Escape and return focus when the initiating control still exists. Server authorization, validation and stale-revision checks remain authoritative.

### Device draft recovery

Reopen the same editor after a restart or expired session and sign in as the same verified owner. Choose **Restore draft** or discard the copy. Recovery never publishes, sends a gift or replays a live action. Explicit sign-out clears Studio copies on this origin and invalidates other open tabs. A browser with blocked or full local storage may be unable to save a copy. Use a trusted device. The browser stores these drafts locally without encryption by the application.

Recovery covers Cup lineups and settings, valid Season and Shop edits and racer definition, artwork references, scene and personality edits in Content Studio. Reopen the matching racer for its copy. Files still uploading and other Content editors are outside this coverage. Cup copies have a 1,500,000-byte limit. Only validated track exports with recognized fields are retained. Reselect rounds with private metadata, replay data or an unsupported import. A stale or invalid copy requires review or discard. Credentials, player searches and pending decisions are excluded.

### Operator tools

- Players looks up an exact registered display name or an account ID and shows paint quantities and progression. Name searches keep the underlying account ID private. Gift-aware lookup additionally returns an opaque immutable-recipient fingerprint; authenticated gift sends and history re-resolve the original lookup and reject reassigned names. See [admin gifting](admin-gifting.md). The read-only profile groups equipped finishes, paint inventory, quests, mastery and racer rewards. History shows up to five recorded paint transactions as net can changes. The last recorded connection is a daily UTC presence observation, not an exact last login. Optional presence or ledger failures leave the core player lookup available. Admin history never initializes a wallet.
- Incidents & Health preserves the authenticated API round trip and adds an independent read-only players-container metadata observation and a bounded HTTP incident feed. Neither reachability nor an empty feed establishes dependency health. See [Production Incident Center](admin-incident-center.md) for coverage, configuration and deployment gates.
- Activity compares new and estimated active profiles over 24 hours and 7, 30 and 90 days. Deletion, guest cleanup and replacement markers exclude those accounts. Driving frequency uses a separate record of time spent racing.
- Marketplace searches published tracks. The selected page and search are scoped to the owner session. Both the game and admin accept catalog cursors up to 8,192 characters. Expanding a listing retrieves the selected revision and uses the moderation preview. Decisions stay in Moderation.
- Cup Studio sorts private drafts by UTC date and offers the frozen practice exports in round order. Browsers can restrict multiple downloads. Individual round downloads remain available. Practice does not produce completion receipts or publish events.

No data migration is needed. Revert the Pages bundle first if rolling back and observe the [Arcade catalog rollback constraint](playground.md#deployment-and-rollback). Verify owner sign-in, non-owner denial, narrow-screen navigation and a real signed publication on the deployed site.

### Server-backed Cup calendar

Cup Studio reads the current week and seven upcoming weeks from the owner-only `GET /trackforge/admin/cup-calendar` endpoint. Each entry distinguishes the active legacy schedule, automatic forecasts, stored editable manifests, locked admissions and closed events. Each summary shows the championship week or an unassigned season, the server’s effective dates in local time, the car, the assigned racer portrait, and any extra podium skin. A forecast is provisional. Consecutive weeks with the same featured car are highlighted. Select an eligible week to prepare a private draft. The Monday UTC date identifies the Cup for publication and can differ from the actual race window. The editor and saved drafts show the corresponding race window when the owner calendar supplies it. Publication still requires the existing readiness checks and explicit confirmation. Storage failures clear stale calendar data and display an explicit error. No new Cosmos container or feature flag.

An unlocked server-managed current Cup now offers Prepare replacement draft, which selects the current Monday UTC. The draft route checks current manifest admission again on preview and save. Legacy, locked and historical Cups cannot be edited this way. Preparing a replacement does not alter the live event; the exact-revision practice and publication checks remain mandatory.


### Players diagnostics

The Players profile includes a dedicated Diagnostics destination alongside Garage, Progress and History. A read-only metric strip uses decoded Career progress, UTC quest periods show canonical targets and recorded claims, and compact collection rows expand on demand. Progress and Diagnostics share quest rendering. Earned/unclaimed describes stored completion, not current eligibility to claim an expired period. The inactive-objective control hides only known zero, unclaimed counters in place; missing values remain unknown and expanded collection data is preserved. Advanced diagnostics exposes stored quest and driver fields with bounded depth and progressive pages. Selecting another player resets the previous profile. Copy diagnostic report and the JSON disclosure use the same allowlisted, bounded diagnostic summary, never account identifiers, raw tracks, mastery keys, authorization tickets or arbitrary strings. The export is not a complete storage document. No API contract, grant rules or persistence changes. Review narrow mobile and desktop layouts before merging.

### Owner support and Race Inspector

Inspect races, orders, reward grants and gifts from the same profile. The owner-only support endpoint resolves the original lookup against its recipient binding. A reassigned name requires a fresh lookup. Its order, reward and recorded-build views are read-only. Use Payments for delivery operations. Garage shows equipped and owned paint, skins and the latest available setup per car from eligible Cup and Arcade evidence. Saved Race and Drift preferences remain on the player's device. Solo Drift receipts omit tuning and official Cup Drift uses fixed settings.

Race Inspector can switch between Career, verified Solo Drift, Ranked, Official Cup and Arcade records. Solo Drift shows up to 32 retained receipts in stored order without an inferred time. Ranked and Arcade show current verified personal bests. Cup shows rounds with retained proof receipts. These three views return up to 25 records each. A missing record cannot establish whether a player attempted a run.

#### Career evidence

The owner-only read endpoints `POST /trackforge/admin/races/list` and
`POST /trackforge/admin/races/detail` resolve an exact registered name or
numeric account ID through the existing player registry and point-read that
account's progress. Responses are non-cacheable; neither route creates a wallet,
issues a ticket, changes progress nor reconciles rewards. Name lookups never
return an account ID. No new container, index, schema, or feature flag.

| Evidence | Authoritative source | Limit |
| --- | --- | --- |
| XP, stars, total and breakdown | Committed Career receipt | Last 32; older receipts may lack details |
| Course identity, car, mode, difficulty | Stored authorized setup in receipt | Canonical course key, not track name/revision |
| Finish time, ghost targets and outcome facts | Receipt details | Client-reported finish facts subject to server sanity checks; not replay verified |
| Ghost mastery reason and objective states | Recorded award decision | No recomputation |
| Active/expired authorization | Single current ticket, projected without ID | Superseded tickets are not retained |
| Receipt timestamp | Receipt commit observation | No fabricated start/finish timeline |

List is newest committed first, at most 25 per page; filter by exact course key
or Career race mode. A cursor is scoped to the selected account, filters and
retained receipt IDs; changed history requires refresh. Unknown race ID
returns `not-recorded`, never an assertion of failure or zero award. Legacy
receipt values remain distinct from absent breakdown/details. Active ticket ID,
raw progress, wallet, replay and credentials are excluded.

Ranked and owned-track verification store best records/certificates, not a
complete Career-correlated history. Cup reconciliation is a separate pipeline.
A client diagnostic journal is local to its device and cannot be inferred from
these endpoints. Race Inspector is under Players (More on mobile). The profile opens it with the same lookup. It shows the retained list, exact race lookup, recorded reward components, objective transitions, verification limits, observed timestamps and a sanitized disclosure/copy. The browser runtime-decodes the versioned allowlist; stale responses are ignored after navigation or logout. No lookup is stored in the URL. Local import, production telemetry correlation, deployed smoke and remaining test matrix are pending.

### Mobile Race Control

Queue timing lives under Reports. Home, Players and Reports stay in the dock. More groups the remaining destinations. Tap the active destination to return to the top. The dock moves to the side on short screens at least 480 pixels wide and under 500 pixels tall. The desktop sidebar appears only when the viewport is at least 960 pixels wide and 500 pixels tall.

Players and Race Inspector share a **Display name** / **Account ID** selector. Account IDs use the numeric keyboard. In a profile, expand **Owned paints** on a car for quantities or tap **Inspect races**. Select a receipt for its reward breakdown. **Change search** keeps the original fields and filters, and **Back to results** restores the last query without another request.

Reports opens the first case needing review and any unfinished retries. Expand another case to inspect its evidence or choose an action. In Marketplace, tap the publication row to load its track preview. In Data analytics and Content Studio, the picker above the results replaces the wide tab row on phones.

Incidents & Health opens on **Incidents**. Expand **Filters** to change the service, severity or review state. **Services** contains dependency checks, recovery tools and account creation limits. **Runtime** contains runtime diagnostics. Migrations starts with a read-only dry run. Further actions appear when available for that batch. Expand **Completed and retired** to check migration history.

The Season Studio schedule links each available week to Cup Studio. Cup Studio opens on Schedule when the calendar is available. Tap a start date to focus one week or **All weeks** to compare the full calendar. Expand a week for **Times & rewards**, **Tracks & rules** and any permitted edits. Tap a local time to inspect its exact UTC value. Course outlines load when opened. The header links the two Studios directly. The current week starts open. Drafts remain private until publication. An [unpublished verified week](weekly-cup-authoring.md#automatic-rotation-for-verified-cups) uses three rotating Classic or Curated tracks and standard rewards when the previous Cup reaches its five-minute cutoff.

Home and Cup Studio both read the owner Cup calendar. Swipe or use the arrows to browse its eight weeks, then open the selected week in Studio. Dates use the device time zone. Expand a timestamp for exact UTC. Scheduling controls and confirmation times retain their explicit UTC labels. Calendar errors offer a retry and never substitute an estimated rotation.

Expanding Tracks & rewards loads bundled outlines locally. For published custom courses, the read-only `course-previews` action on `POST /admin/cup-drafts` checks the calendar horizon and published revision, then returns names, IDs and bounded outlines. Deploy the API with the admin site. Home badges reflect review counts, pending verifications, missing publication or observed failures. Incident evidence can be incomplete and does not establish whether a reward was delivered.

Hold a navigation button for shortcuts or open Quick actions in More. The five recent players, scroll positions, expanded weeks and filters live in memory for the current owner session. Undo restores a cleared marketplace search. Schedule, moderation and publication actions keep their separate safeguards.


## Content Studio (owner-only)

Import existing bundled skins or author cosmetic artwork with Normal and Advanced controls, bounded PNG/WebP validation, an optional local resize/compress step, shared game-render previews and immutable owner catalog revisions. Catalog publication does not release an item, replace bundled game assets or grant it to players. See [Content Studio MVP](content-studio.md) for the scope, verification and release boundary.

### Data analytics

In Operations, open Data analytics. Economy shows paint grants by color and
source, spending and conversions. Gameplay shows synced quest finishes, builds,
vehicle share and coverage gaps. Choose 1, 7 or 30 UTC days ending on the
selected date. Drag the trend chart or use arrow keys to inspect a day.
The current day is partial. Each sync time refers to that report's feed.
Net paint is grants minus skin spend plus cans received in conversions
minus cans traded away. Gameplay divides finishes by all days selected,
including zero days. Older unclassified records can make totals incomplete.

Owner-authenticated `GET /api/trackforge/admin/analytics` with
Deploy the Shop-aware daily feed processor before opening the storefront. Keep one
version of the timer active. Preserve that processor and its event markers during
a client rollback. Older processors can skip Shop receipts or recount a partially
committed page. Check the economy checkpoint for pendingOverflow and wait for
the current processor to finish before changing the timer. Preserve the existing
paint checkpoint and report gaps in Shop coverage instead of resetting it.

The Shop economy section adds recorded coin credits, gross purchase spend,
manual and checkout sales, purchases by car and cosmetic, and independently recorded
Super Rare paint debits. An operation and its linked paint debit are each counted once.
Previously skipped receipts can make historical coverage incomplete. Coin gifts
count on their UTC claim date, separately from SR credits. Gift revocations, cosmetic
gifts and rehearsals contribute no coin income. Terms revisions show the actual
spend and price range paid by players. The report keeps up to 16 named revisions
and groups earlier purchases, with a separate total for unclassified receipts.

The stock timer reads at most five pages of 128 projected accounts per invocation.
The dashboard reads the last complete sweep from `shop-stock-v1/stock` while the
next sweep resumes. It shows the collection interval, coverage, outstanding coins,
and the median and 90th percentile for sellable SR. The highest bucket starts at
1,025 cans. Accounts deleted after their page was sampled disappear on the next
complete sweep. A sweep spans an interval, so compare its dates to the ledger
window before investigating differences.

Mean hours to first purchase includes accounts with a known first SR sale and
a first purchase at or after that sale. A combined checkout counts as zero hours.
A prior purchase funded by gifts and older wallets with incomplete histories are
excluded. The sample size appears with the report.

`report=economy` or `report=activity`, `days` and `end` (YYYY-MM-DD)
reads a checkpoint and a bounded range from one analytics partition.
Shares use summed counts across the entire window. See also
[Cup and season analytics](cup-season-analytics.md).

#### Players

Data analytics opens on Players. The home activity card uses the base
request. The Players tab adds `?accounts=1` for current account types and
race milestones. No player IDs, email addresses or login subjects appear
in the reports.

- Active estimates use the latest daily connection, progress write or
  enabled device session per profile. Each rolling period includes new
  players. The blue and orange bar together show active profiles on the
  same scale across rows. Orange marks the new subset.
- New means the first successful online progress initialization, including
  guests. The server stamps `firstSyncedAt` once. Linking a guest keeps
  the same ID. Existing profiles without that timestamp stay unclassified.
  Offline-only play and acquisition sources such as itch.io are outside
  coverage. Profiles lost to cleanup leave the rolling sample.
- Current sign-in method groups active profiles by email OTP, Google,
  guest or unknown. The registered share uses identified email and Google
  accounts only. A failed or over-budget lookup (20 pages of 250, up to
  5,000 guest-format owners) leaves the activity counts available.
- Reported finishes are accepted race-finish activity receipts, including
  client reports. Each of three flags is set with the progress transaction.
  The chart uses profiles first synced within 30 days whose observation
  window has closed. Windows cover hours [0, 24), [24, 48) and [168, 192)
  after first sync, by receipt time. Each row has its own denominator.
  There is no backfill from modification times.

#### Race time and regulars

An updated game client counts foreground simulation ticks from race start
through finish, including partial runs, restarts, ranked and official Cup
races. Menus, countdowns, pauses, spectator time, private Cup practice,
rehearsals and trials are excluded. Time is an estimate for analytics only.
The game never uses it to grant rewards or validate competition results.

Authenticated `POST /api/trackforge/driving-time` accepts up to 11 cumulative
minute totals in milliseconds for the current UTC minute and the preceding
ten. The server derives the owner. The client batches in memory during long
races and flushes at lifecycle boundaries. It retries transient interruptions
within that window. Loss of connectivity, clock skew, app termination and
older builds can leave time unreported. Overlapping devices or process
restarts in the same minute use the largest reported total, so retries
cannot inflate it and separate runs within that minute can be undercounted.

One `driving-time` item in the player partition stores up to 31 UTC day
totals and 11 minute totals. Conditional writes share the deletion and guest
guards. The item requests a 32-day TTL. When container TTL is disabled, old
entries roll off on the next write and account purge removes the item.

At 00:15 UTC, `trackForgeProjectDrivingAnalytics` rebuilds a single aggregate
in the existing analytics store under `driving-analytics-v1/latest`. It
reads recent records and deletion markers, each capped at 40 pages of 250,
and retains the last successful snapshot on failure. Watch timer freshness
and Cosmos charges as the audience grows. The first successful projection
starts coverage. Only full UTC days following that boundary are eligible.

`?report=driving` reads this aggregate independently. For 1, 7 and 30 complete
UTC days, the average is total synced driving time divided by unique racing
profiles in the period. The frequency chart counts days with positive driving
time per racer. Daily regulars are racers with all 7 or all 30 days divided
by everyone with at least one day in that same window. Zero racers means an
undefined rate. A delayed snapshot keeps its original end date.

## Account creation limits

Incidents & Health exposes the network, installation daily/monthly and global
new-account quotas. Save changes explicitly; stale revisions require refresh.
These settings govern creation across all supported providers, not normal
sign-in, refresh or linking an existing player. Only quota definitions are
cached briefly; atomic consumption is shared across API instances.
See [authentication and stable player identity](authentication-foundation.md#account-creation-abuse-policy)
for storage, cache, privacy, and rollout requirements.

## Arcade Studio

The dashboard controls live courses and upcoming rotations under **Live events → Arcade Studio**. In the game, choose a mini-game under **New Track → Point to point** and use **Save** to update a private draft. Older local copies stay on their device until explicitly saved. Publishing hides the saved revision from the editor. Reopen it under **More filters → Published**. Preview each course under its game, then confirm publication, replacement or withdrawal. Each publication has a new leaderboard. See [Arcade tracks and Studio](playground.md) for the rules and verification steps.

- The game route `trackforge/arcade` requires a game account. Only the configured Google owner, including a verified linked account, can stage a snapshot. Only registered accounts can post. The dashboard route `trackforge/admin/arcade` uses the independent admin origin and owner session.
- Staged course copies and live selections use dedicated non-player partitions of the existing inbox container. Score rows use one records partition per published edition. No Arcade data goes through the marketplace, regular track sync, weekly Cup, or currency flows.
- Deploy the API with its bundled Arcade verifier before using Studio. Deploy the dashboard and game builds to expose their controls. A fresh environment has an empty lineup until the owner publishes a course.

### Tuning analytics (Data → Tuning)

The owner-only report groups the most recently completed setup of each online player by car and discipline. It includes Career normal, ghost and time-trial finishes (client-reported setup at authorization), and replay-verified Solo Drift finishes (actual verified proof build). It excludes unfinished runs, offline finishes, Cup, Arcade, and multiplayer runs. Older clients without setup evidence are not counted as stock; stock Race setups are shown separately. No backfill is performed, so the 1-, 7- and 30-day windows accumulate coverage after release.

Each player contributes at most once per car and discipline per window. A driver who uses multiple cars is counted once in the all-car total for that discipline. Heatmap percentages exclude stock and show the distribution of individual stat values; the most popular exact tuned setups include their unique-driver counts. This is a player-weighted latest-setup report, not a count of race starts or runs.

Observations are stored in the existing atomic progress finish transaction, capped at eight entries per account and pruned on subsequent observations after 30 days. No new per-finish database calls, per-frame work, or raw event stream are introduced. A daily 00:25 UTC projection reads only the two required fields from recently updated progress documents, checks deletion fences, and writes a single aggregate snapshot to the analytics container. The owner UI reads this snapshot without scanning players. Each scan has a 40-page budget of 250 items per page; if the budget is exceeded or a projection fails, the previous complete snapshot remains visible with its timestamp. Raw identities are not persisted in the aggregate.
