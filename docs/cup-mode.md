# Cup mode — track lists and multiplayer rounds

## Player contract

- The Home menu has one **CUP** entry. It opens the championship hub, not a race.
- Add any race-ready saved/official track, move entries up/down, or remove them. Repeats are allowed.
- A lineup has 0–12 entries while editing; starting requires 1–12 valid tracks.
- The Curated Cup contains Playroom Clover for tight turns, Harbor Grid for speed and braking,
  and the official point-to-point Rally finale. Selecting a preset does not replace the custom lineup.
- A point-to-point Cup round is a single run, as in other race modes; circuit rounds keep their
  existing single-lap Cup format. The four legacy official circuits remain the default lineup.
- The **last built lineup** is remembered on this device. There is no Cup save-preset library.
- **Start Cup** uses the selected preset or custom lineup. An unfinished **Resume Cup** continues with the
  original lineup, even if the player has edited the builder after starting.
- Each AI-based Cup race retains existing 10/6/4/2 placement scoring; Cup checkpoints and best placement
  are saved. The original four official tracks remain the default/legacy sequence.

Solo Cup rounds open on the real starting grid. The countdown identifies the
round and track, and the curated stages describe the section to watch for.
When dynamic zoom is enabled, the camera starts wider and settles before GO.
Reduced-motion mode uses the regular race framing.

## Nearby Cup

- From **Nearby Race → Host Cup** or the Cup builder, the host opens one Nearby room
  using the current ordered lineup. Guests find/join it the usual way.
- Entering from Nearby makes **Host Nearby Cup** the primary action; entering
  from Home opens the same dedicated Nearby setup. Adding or cancelling a track
  preserves the entry context, including the Back destination.
- The host starts round one once guests join. After all participants finish, **Next Cup Race**
  sends the next track to everyone via the existing reliable prepare/track-transfer lifecycle;
  the room is not dropped between rounds.
- Each participating slot earns 10/6/4/2 points per finish place, with DNF/left earning no points.
  Cumulative standings appear in the results view on each device; the final round ends the Cup
  and does not offer another rematch. Single-race Nearby mode remains available.
- The reliable `prepare` message optionally carries bounded `cupIndex` and `cupTotal`; absent
  fields identify existing single-race rooms. Each peer calculates scores from received finish
  events. All-round state is transient and cleared when leaving/disconnecting. No online Cup
  history or synchronized Cup preset is stored.

## Storage and compatibility

`trackforge-cup-v1` keeps the `version: 2` envelope with an optional `lineup` array.
The solo checkpoint may contain frozen `trackIds`; older checkpoints without `trackIds`
resolve to the original four official tracks. Malformed or oversized stored lineups reset to the
default; an intentionally empty lineup is preserved. A removed/invalid track prevents starting
or resuming that Cup until the lineup is corrected (or a new Cup is built).

## Regression checks

- `tests/domain/circuitCup.test.ts`: custom sequence, scoring and bounds.
- `tests/infrastructure/cupRepository.test.ts`: last built lineup, empty lineup and legacy migration.
- `tests/ui/cupModal.test.ts`: edit actions and disabled start for empty lineups.
- `tests/application/nearbyRace.test.ts`: two rounds in one room, cumulative points, final cutoff.
- `tests/application/nearbyControlProtocol.test.ts`: bounded metadata.
- `qa/browser/cup-progress.spec.mjs`: reload/resume and final standings in a mobile viewport.

## Classic and Curated leaderboards (casual v2)

- Classic has four rounds and Curated has three. Each preset starts a stock time trial with one human driver and at most one non-colliding ghost. All four factory cars share one board per Cup. The fastest exact combined time in milliseconds wins and identical times share rank. Cup Score is floor(1,000,000,000 / total milliseconds).
- New presets use `classic-v2` and `curated-v2` with the single compatibility value `normal`. There is no difficulty setting. The server checks the ordered lineup, a measured first-place solo finish in every round and no week. These casual runs have no Weekly Cup attempts, rewards or verification receipts.
- Existing checkpoints, saved results and pending submissions stay on their original `classic-v1` or `curated-v1` difficulty boards. No historical times are copied. Older clients retain access to those boards. Custom lineups matching the previous presets keep their existing AI rules and cannot enter either v2 board. Other custom and Nearby Cups remain local.
- View top 25 and personal best from the dedicated leaderboard browser. Finish Cup is the explicit intent to publish the eligible result under the displayed in-game name. The best result per account/category is retained; slower attempts never overwrite it. The in-game leaderboard is read-only; a better completed run automatically replaces the previous best. Only the separate [leader replay request](cup-rivals.md) returns ghost data. Google subjects, emails, private tracks and inventory remain private. This is client-reported, **casual/unverified** competition, not an anti-cheat or reward authority. No reward grants or online submission retries from gameplay.
- Reuse the existing Cosmos records container, partitioned by a digest of the board and difficulty, with a distinct document kind, deterministic per-account key and optimistic conditional writes. TOP 25 orders by timeMs ASC; ensure /timeMs/? is range indexed (the default wildcard policy covers it). Existing records already contain timeMs; no rewrite is required. The legacy rankKey is retained for rollback only. The ranking: time-v1 response marker protects updated clients from displaying a stale points-ranked API as time-ranked. Previously discarded faster runs cannot be recovered. No new container or feature flag. The board versions must be bumped when competitive course/physics rules materially change; older boards require an archive/withdrawal policy before rollover. Exact global rank uses 1 + the count of strictly faster results in the selected partition. Total players and bounded neighboring results use the same board and difficulty; exact ties share rank. These live reads are advisory, not a frozen snapshot. The leaderboard loads on open/filter changes, with top three, personal placement, nearby racers and expandable top 25. No new container or index required with the existing timeMs range index. Monitor RU as the board grows.
- Finish Cup persists the completion before attempting online publication. Disconnected or failed publication retains each distinct result in a durable device outbox. The 64-entry limit applies to results still eligible for publication; weekly results close at their original UTC week rollover and remain locally listed until discarded. Closed results do not consume retry capacity and can be discarded without reconnecting the original account. Completed Cups lists pending submissions independently of the latest result; only server acknowledgement plus a successful local commit, or explicit discard, removes a pending entry. A full retryable queue refuses to clear a final checkpoint until space is available. A completed checkpoint is archived before starting another Cup. All connected/remembered accounts are frozen at Cup start, and legacy/guest results are bound on first explicit publication; retrying under another account is blocked. Legacy participation outboxes are retired; podium eligibility requires a published solo result. No historical migration or cross-device checkpoint synchronization.

## Weekly World Cup (solo v2)

- The championship hub hero is preloaded after account restoration without blocking startup. One account-scoped active manifest is persisted locally, decoded and checked against its effective window before reuse; refresh it on entry/foreground and poll while the Cup is open. Expiry deletes the persisted manifest and aborts its pending menu requests. On a server-confirmed week or revision change, discard the previous manifest, rank and remote-course menu cache before publishing the replacement. Keep active race/checkpoint data intact. The server does not push calendar changes; an early switch is detected at the next successful refresh or authoritative race-preparation read. Metadata can render before courses are ready. The three remote courses download concurrently into the existing immutable in-memory course cache; preparation remains disabled until the lineup is available. A course/rank failure does not erase a valid event card. Preparing/starting still revalidates the server revision and account. The personal worldwide rank is prefetched in memory with account/epoch guards, never persisted, and reused while the manifest refreshes; connected players without a published result are Unranked, disconnected/loading/unavailable states are distinct. The authenticated hub reads the current board when opened to display the first three published racers with their equipped portraits (or initials) and exact-time shared ranks. It reuses the full board response for the personal rank while retaining a previously loaded rank if the board request fails. The detail view still uses the preloaded or rank-only result; a client without rank-only support retains the existing on-open fallback. No additional background leaderboard polling or unauthenticated reads are introduced. No physics or award changes.

- If menu reads finish during a race or an edit, the reader merges the results in memory. On return to Home it checks the account, session and event window before displaying them. Overlapping menu, preparation and resume requests for the same week, revision and track share one validated download. Each caller can cancel independently. The last cancellation aborts the download and a failed read can be retried immediately. Official round tickets retain their separate server checks.
- Three rotating official tracks, one lap/run each. A new weekly checkpoint freezes the week, lineup, stock car and solo ruleset. All four factory cars remain eligible. No AI opponents, difficulty choice, random starting grid or garage performance tuning. A personal-best ghost is optional and non-colliding; its absence does not change the race mode.
- One worldwide leaderboard per week. The API uses board `weekly-v2` and the fixed compatibility transport slot `normal`; other difficulty values are rejected. New verified elapsed-time Cups sum the recorded microseconds before calculating rank and Cup Score. The board rounds the total once for display. Equal displayed times can have different ranks. Older Cups keep their original per-round rounding. Calibrated lineups continue to rank by points. Only completed rounds with measured times qualify. One best per account per week; retries are unlimited. Ties share rank.
- Legacy `weekly-v1` results and checkpoints keep their old identity and can never qualify on the solo board or receive podium rewards. Existing Classic/Curated boards retain compatibility; custom and Nearby remain local. Historical data is not rewritten. New solo results are never counted as a local first-place championship.
- The in-game leaderboard exposes only the current solo Weekly board and previous solo weeks, plus Classic and Curated. Legacy AI weekly results and withdrawal remain supported by the API for older clients, but neither has a control in the current leaderboard.
- The prefetched Weekly Cup rank and detail badge use `GET .../cup-leaderboard?response=rank` and receive `{ ranking: "time-v1", rank: number | null }`. The server reads the viewer's eligible best and counts only strictly faster eligible times, so ties share rank. Weekly reads apply that week's featured-car rule. Dedicated Cups retain published finish times in rank and field size after withdrawal or erasure, matching settlement. The leaderboard labels these results Anonymous racer and provides no personal best, moderation action, avatar or replay for them. Leader practice remains available when a public racer shares first place. Older servers may ignore the selector and return the existing full leaderboard response; clients adapt that response when its ranking marker is `time-v1`.
- Publication is accepted only during the run's original UTC week. Card eligibility comes from a published finish on the closed solo leaderboard starting November 30, 2026. Reconciliation awards cosmetics after closure and a short grace period. No verified replay/anti-cheat guarantees or paint payouts yet.
- POST mutations keep the combined leaderboard response by default. Updated clients may request `?response=ack`; after the mutation is durable, the API returns `{ accepted: true, action: 'publish' | 'withdraw' | 'claim-reward' }`, with `weeklyReward` on a successful claim. This acknowledgement does not contain ranking data, so clients refresh the leaderboard separately. Older clients retain the combined response contract.

## Championship navigation

The Cup hub opens dedicated Classic, Curated, Custom, Weekly, Nearby and leaderboard views. Browsing or starting fixed presets does not overwrite the custom builder lineup. Nearby hosting and the custom builder keep their lineup when returning from track selection. The hub prioritizes an existing solo checkpoint. AI-based Cups use the saved race preference. Weekly, Classic and Curated time trials ignore it. Finish Cup automatically attempts publication for eligible connected players; the final screen has one finish action, championship standings, and collapsed last-race details; the latest completion and pending publication outbox survive reloads independently of the active checkpoint (weekly publication still expires at rollover). Version 2 saves migrate the earlier unpublished single result into the outbox; older discarded completions cannot be reconstructed. API deployment is required for time ranking and the server-side season-close gate.

## Competitive weekly bonus (contract only; not active)

The future server-verified placement bonus is non-stacking: top 1% = 20 cans, top 5% = 10, top 25% = 5. Use exact rank / eligible field size (no rounding up; small fields may have no qualifying tier). The podium collectible is separate from this future bonus. Do not award cans from the casual client-reported board. Before activation: version the competition rules, verify authoritative replay inputs against frozen tracks/physics, finalize immutable verified standings at UTC rollover, use the single weekly solo board (one bonus per account/week), and grant through an idempotent account-partition receipt using the closed week's featured car and 68/20/9/3 rarity distribution. Public withdrawal must not mutate finalized eligibility; retries must not duplicate grants. No grant endpoint or advertised live bonus is added by this change.

## Season 1 racer cards

Weekly Cup’s **View racer cards** opens read-only previews of Common, Rare, Super Rare and Legendary for the Cup’s featured racer, including its published revision when configured. The preview is available before earning any card and does not change progression. Pending earned cards retain a separate reveal action. Back returns to the Cup detail.

From the November 30, 2026 Blue Cup, a published eligible finish earns one card after closing and the settlement grace period. World ranks 1–3 earn Legendary. The top 5% earn Super Rare and the top 25% earn Rare after the higher tiers have been applied. The percentile cutoffs round down and the remaining finishers earn Common. Equal times share a rank.

The private inventory records one award per Cup week. It keeps the world rank and field size independently of rank changes on the public board. A closed withdrawal removes the name and replay from the board but retains the time and car so other awards can still use the same standings. In legacy casual Cups, a pre-close withdrawal removes the result. Dedicated Cups retain anonymous published finish times before and after closure.

The Weekly Cup links to Garage → Racers. Reveal an earned card, equip it, or inspect it later. Repeat awards add to the card history and the best result appears on the card in the collection. Existing podium outfits remain available. After the server settles a closed Weekly Cup and the next successful cloud inventory sync returns an unopened card, the foreground home screen automatically opens and animates the oldest pending award. It never interrupts a race or another dialog. Continue acknowledges the actual award; dismissal leaves it available in Garage → Racers. No sample cards are exposed in Profile.

During the five-minute settlement grace period, the Championship hub shows the previous event's "Finalizing results" status without blocking the new event. After the grace period, the notice offers the existing Racer Cards reconciliation action for the remainder of the first 24 hours after closure (unless the account already has the previous week's card). This is a reminder, not an entitlement or delivery confirmation. When account reconciliation reports pending Cup finalization or additional closed candidates to check, the hub displays Cup rewards pending beyond this reminder window until a later reconciliation clears the status. The current Cup remains independently available under its existing eligibility rules. Open Cup views refresh at rollover, settlement and notice expiry without continuous polling. Rewards still use the existing server reconciliation and inventory refresh path; the notice does not change eligibility or grant rewards itself.

## Weekly featured-car eligibility

The solo Weekly World Cup (`weekly-v2`) automatically uses the featured car for that UTC week, independent of the quick-race selection. Each round uses that car's saved garage build; stock builds remain eligible. Existing wrong-car results are ineligible for ranking, personal best, counts, neighbors and podium settlement. They are retained in storage for audit and may be replaced by any valid featured-car time, even a slower one. Wrong-car local solo checkpoints and publication entries are no longer eligible. Other Cup boards retain their existing rules.

Existing first-week results are discovered on account synchronization after the Cup closes. Players do not need to republish. Only eligible Blue results qualify; the server uses the existing solo leaderboard records and no manual database edit is required.


## Public leaderboard portraits

All Cup standings (including archived weeks and nearby rank rows) show a static circular portrait for an equipped, earned avatar. Use the single account-wide equipped avatar independently of the recorded car; unrevealed racer cards are not displayed. Otherwise use an initial. The eight dedicated 128 × 128 WebP portraits in `src/assets/avatars/portraits` are individually face-framed from the original artwork; regenerate with `python3 scripts/generate-racer-portraits.py` (Pillow 12.2.0). Static circular rarity rings match the collection palette: Common blue, Rare silver-blue, Super Rare purple and Legendary gold. Initials have no ring. Portraits and rings are painted artwork, not additional glass or animation. Names remain single-line with ellipsis; the full name is retained in the row's accessible text and title.

The API returns only optional `avatar: { car, rarity }` metadata, read from the current inventory when loading a full leaderboard. New result records retain their authenticated owner privately for lookup and the existing Cup account-deletion path. Historic records can be resolved without republishing if the registered name still resolves to the owner verified by the deterministic result ID and creator key; renamed or otherwise unresolved historic identities safely fall back to initials. Hidden or blocked rows never resolve inventory or return avatars. Rank-only and leader-ghost responses remain unchanged. No new container, migration, or public account identifier is required. Monitor full leaderboard read latency and Cosmos RU; avatar lookups are deduplicated and limited to six concurrent rows. Deploy the API before the updated client; older responses still display initials.

If one portrait lookup fails, the leaderboard still returns the standings and other available portraits. The affected row displays its initial. The API logs the first failure per response. Ranking, ownership verification and moderation checks remain mandatory.
