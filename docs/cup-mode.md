# Cup mode — track lists and multiplayer rounds

## Player contract

- The Home menu has one **CUP** entry. It opens a builder, not a race.
- Add any race-ready saved/official track, move entries up/down, or remove them. Repeats are allowed.
- A lineup has 0–12 entries while editing; starting requires 1–12 valid tracks.
- The builder offers an explicit **Load Curated Cup** preset: Playroom Clover for tight turns,
  Harbor Grid for speed and braking, and the official point-to-point Rally finale. Loading the
  preset replaces the editable lineup while an unfinished Cup keeps its frozen original lineup.
- A point-to-point Cup round is a single run, as in other race modes; circuit rounds keep their
  existing single-lap Cup format. The four legacy official circuits remain the default lineup.
- The **last built lineup** is remembered on this device. There is no Cup save-preset library.
- **Start new Cup** uses the current lineup. An unfinished **Resume Cup** continues with the
  original lineup, even if the player has edited the builder after starting.
- Each solo Cup race retains existing 10/6/4/2 placement scoring; Cup checkpoints and best placement
  are saved. The original four official tracks remain the default/legacy sequence.

Solo Cup rounds open on the real starting grid. The countdown identifies the
round and track, and the curated stages describe the section to watch for.
When dynamic zoom is enabled, the camera starts wider and settles before GO.
Reduced-motion mode uses the regular race framing.

## Nearby Cup

- From **Nearby Race → Host Cup** or the Cup builder, the host opens one Nearby room
  using the current ordered lineup. Guests find/join it the usual way.
- Entering from Nearby makes **Host Nearby Cup** the primary action; entering
  from Home keeps **Start New Cup** primary. Adding or cancelling a track
  preserves the entry context, including the Back destination. Solo resume
  and start remain available as secondary actions when hosting.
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

`trackforge-cup-v1` keeps the `version: 1` envelope with an optional `lineup` array.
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

- Classic (four official circuits) and Curated (three official stages), with distinct Easy, Normal and Hard boards. The exact ordered lineup must match; custom and Nearby Cups remain local. Solo Cup uses stock cars. All four cars compete on the same board, with the car shown alongside the result. Local championship points remain 10/6/4/2 per round. Global ranking instead uses the lowest exact total race time in milliseconds. Display Cup Score = floor(1,000,000,000 / total milliseconds), higher is better; equal rounded scores do not imply equal rank. Identical times share a rank. Every round must have a measured finish time. Legacy checkpoints without measured times are still resumable but are not publishable.
- View top 25 and personal best from the Cup builder. After the final round or a resumed final checkpoint, explicitly publish a result under the displayed in-game name. The best result per account/category is retained; slower attempts never overwrite it. A player can remove their own result. No Google subject, email, private track, ghost or inventory is published. This is client-reported, **casual/unverified** competition, not an anti-cheat or reward authority. No reward grants or online submission retries from gameplay.
- Reuse the existing Cosmos records container, partitioned by a digest of the board and difficulty, with a distinct document kind, deterministic per-account key and optimistic conditional writes. TOP 25 orders by existing numeric timeMs (requires a range index on /timeMs/?; default wildcard indexing covers it, verify the production policy before rollout); personal-best replacement compares timeMs only. The legacy rankKey is still written in its original format for rollback, but ignored by the new ranking. Existing records already contain timeMs; the new API reads them in place, with no destructive backfill, partition change or leaderboard ID change. The optional ranking: time-v1 response marker lets new clients avoid mislabeling an old API response. Existing clients can still decode the response and submit the same payload, but their old UI may describe the order incorrectly until updated. The previously stored points-first best is migrated as-is; faster historical runs that were discarded under the previous rule cannot be recovered. No new container or feature flag. The board versions must be bumped when competitive course/physics rules materially change; older boards require an archive/withdrawal policy before rollover. Exact global rank outside the top 25 and rotating weekly challenges are follow-up work.
- Publication is explicit and requires connectivity. The finished checkpoint is retained until Finish Cup; finishing without publication remains local. No auto-publication, historical migration, or cross-device Cup checkpoint synchronization in v1.

## Weekly World Cup (casual v1)

- New weekly solo championship, independent of the custom lineup. Three official tracks rotate through the five-course catalog; the ordered lineup and UTC Monday week ID are frozen in the checkpoint. The start action uses the displayed week and refuses a stale screen. Complete an old checkpoint locally after rollover, but only publish during its original week. The server, not client clock, determines publishing eligibility.
- A distinct board per week and difficulty; the same exact-time ranking and one best per account apply. Browse past weeks and withdraw your own entries. No scheduled jobs or additional Cosmos containers. Historical partitions remain available; no cross-partition query. All-time boards remain unchanged.
- On completion within the original week while using a connected or remembered account, permanently earn the server-selected World Cup racer collectible for the weekly featured paint car (four possible IDs). It is a participation collectible, not a placement prize, and can be equipped in Garage → Racers. No new racer artwork or paint balance is granted. Private completion is durably queued and reconciled through the reward ledger even after rollover; public publication is optional. Older public results can be claimed or withdrawn without losing their earned entitlement. See cloud-progression.md for the reward integrity contract. No client-provided reward IDs or replay verification. Explicitly casual; no ranked/economic rewards.
