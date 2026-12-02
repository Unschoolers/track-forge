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

## Global Cup leaderboards (casual v1)

- Classic (four official circuits) and Curated (three official stages), with distinct Easy, Normal and Hard boards. The exact ordered lineup must match; custom and Nearby Cups remain local. Solo Cup uses stock cars. All four cars compete on the same board, with the car shown alongside the result. Local points remain 10/6/4/2; global ranking is lowest exact elapsed milliseconds, displayed as Cup Score = floor(1,000,000,000 / total milliseconds). Identical exact times share rank. Every round must have a measured finish time. Legacy checkpoints without measured times are still resumable but are not publishable.
- View top 25 and personal best from the dedicated leaderboard browser. Finish Cup is the explicit intent to publish the eligible result under the displayed in-game name. The best result per account/category is retained; slower attempts never overwrite it. The in-game leaderboard is read-only; a better completed run automatically replaces the previous best. No Google subject, email, private track, ghost or inventory is published. This is client-reported, **casual/unverified** competition, not an anti-cheat or reward authority. No reward grants or online submission retries from gameplay.
- Reuse the existing Cosmos records container, partitioned by a digest of the board and difficulty, with a distinct document kind, deterministic per-account key and optimistic conditional writes. TOP 25 orders by timeMs ASC; ensure /timeMs/? is range indexed (the default wildcard policy covers it). Existing records already contain timeMs; no rewrite is required. The legacy rankKey is retained for rollback only. The ranking: time-v1 response marker protects updated clients from displaying a stale points-ranked API as time-ranked. Previously discarded faster runs cannot be recovered. No new container or feature flag. The board versions must be bumped when competitive course/physics rules materially change; older boards require an archive/withdrawal policy before rollover. Exact global rank uses 1 + the count of strictly faster results in the selected partition. Total players and bounded neighboring results use the same board and difficulty; exact ties share rank. These live reads are advisory, not a frozen snapshot. The leaderboard loads on open/filter changes, with top three, personal placement, nearby racers and expandable top 25. No new container or index required with the existing timeMs range index. Monitor RU as the board grows.
- Finish Cup persists the completion before attempting online publication. Disconnected or failed publication retains each distinct result in a durable device outbox. The 64-entry limit applies to results still eligible for publication; weekly results close at their original UTC week rollover and remain locally listed until discarded. Closed results do not consume retry capacity and can be discarded without reconnecting the original account. Completed Cups lists pending submissions independently of the latest result; only server acknowledgement plus a successful local commit, or explicit discard, removes a pending entry. A full retryable queue refuses to clear a final checkpoint until space is available. A completed checkpoint is archived before starting another Cup. All connected/remembered accounts are frozen at Cup start, and legacy/guest results are bound on first explicit publication; retrying under another account is blocked. Legacy participation outboxes are retired; podium eligibility requires a published solo result. No historical migration or cross-device checkpoint synchronization.

## Weekly World Cup (solo v2)

- The championship hub hero reads the current solo board's personal worldwide rank on open. A connected player without a published result is Unranked; disconnected, loading and unavailable states never imply an unranked result. Navigation cancels the read. The full leaderboard and hero share exact-time tie handling.

- Three rotating official tracks, one lap/run each. A new weekly checkpoint freezes the week, lineup, stock car and solo ruleset. All four factory cars remain eligible. No AI opponents, difficulty choice, random starting grid or garage performance tuning. A personal-best ghost is optional and non-colliding; its absence does not change the race mode.
- One worldwide leaderboard per week. The API uses board `weekly-v2` and the fixed compatibility transport slot `normal`; other difficulty values are rejected. The ranking is combined exact elapsed milliseconds; displayed Cup Score is derived from that time. Only completed rounds with measured times qualify. One best per account per week; retries are unlimited. Ties share rank.
- Legacy `weekly-v1` results and checkpoints keep their old identity and can never qualify on the solo board or receive podium rewards. Existing Classic/Curated boards retain compatibility; custom and Nearby remain local. Historical data is not rewritten. New solo results are never counted as a local first-place championship.
- The in-game leaderboard exposes only the current solo Weekly board and previous solo weeks, plus Classic and Curated. Legacy AI weekly results and withdrawal remain supported by the API for older clients, but neither has a control in the current leaderboard.
- Publication is accepted only during the run's original UTC week. No participation rewards. Podium avatar eligibility is based on the closed solo leaderboard starting December 7, 2026. Reconciliation awards cosmetics after closure and a short grace period. No verified replay/anti-cheat guarantees or paint payouts yet.
- POST mutations keep the combined leaderboard response by default. Updated clients may request `?response=ack`; after the mutation is durable, the API returns `{ accepted: true, action: 'publish' | 'withdraw' | 'claim-reward' }`, with `weeklyReward` on a successful claim. This acknowledgement does not contain ranking data, so clients refresh the leaderboard separately. Older clients retain the combined response contract.

## Championship navigation

The Cup hub opens dedicated Classic, Curated, Custom, Weekly, Nearby and leaderboard views. Browsing or starting fixed presets does not overwrite the custom builder lineup. Nearby hosting and the custom builder keep their lineup when returning from track selection. The hub prioritizes an existing solo checkpoint. AI-based Cups use the existing saved race preference; the Weekly World Cup ignores that preference. Finish Cup automatically attempts publication for eligible connected players; the final screen has one finish action, championship standings, and collapsed last-race details; the latest completion and pending publication outbox survive reloads independently of the active checkpoint (weekly publication still expires at rollover). Version 2 saves migrate the earlier unpublished single result into the outbox; older discarded completions cannot be reconstructed. API deployment is required for time ranking and the server-side season-close gate.

## Competitive weekly bonus (contract only; not active)

The future server-verified placement bonus is non-stacking: top 1% = 20 cans, top 5% = 10, top 25% = 5. Use exact rank / eligible field size (no rounding up; small fields may have no qualifying tier). The podium collectible is separate from this future bonus. Do not award cans from the casual client-reported board. Before activation: version the competition rules, verify authoritative replay inputs against frozen tracks/physics, finalize immutable verified standings at UTC rollover, use the single weekly solo board (one bonus per account/week), and grant through an idempotent account-partition receipt using the closed week's featured car and 68/20/9/3 rarity distribution. Public withdrawal must not mutate finalized eligibility; retries must not duplicate grants. No grant endpoint or advertised live bonus is added by this change.

## Podium racer avatars — replaces participation collectibles

Starting with the UTC week of December 7, 2026, the featured car's four existing manga assets are exclusive cosmetics awarded to final worldwide ranks 1–3 on the single solo board (exact elapsed-time ties share placement). No participation entitlement is created or delivered. The old IDs are retired from public inventory/equipment but stored records and audit evidence are not deleted. No cash or paint bonus is granted. This is still a casual client-reported board, not anti-cheat verified competition. Publication creates a private candidate before writing the result; reconciliation settles candidates after close plus a five-minute grace period, using an immutable third-place cutoff in the existing records partition. Closed withdrawal settles against the frozen cutoff before deleting a result. Grants are idempotent by permanent outfit ID; no new container or scheduled job is required. New IDs are car:podium-racer. Existing records are not retroactively promoted. The first full season avoids awarding users who raced on a different advertised rule. Current selected car controls the equipped overlay; the startup overlay appears after authenticated restoration. No racer image is loaded into gameplay or a critical startup atlas.

## Weekly featured-car eligibility

The solo Weekly World Cup (`weekly-v2`) automatically uses the featured car for that UTC week, independent of the quick-race selection. Each round uses that car's saved garage build; stock builds remain eligible. Existing wrong-car results are ineligible for ranking, personal best, counts, neighbors and podium settlement. They are retained in storage for audit and may be replaced by any valid featured-car time, even a slower one. Wrong-car local solo checkpoints and publication entries are no longer eligible. Other Cup boards retain their existing rules.
