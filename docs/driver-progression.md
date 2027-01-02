# Driver XP and track mastery

## Approved scoring foundation

Lifetime XP begins at zero, with driver level zero. The XP required to reach the next level is 1,000 + 100 × currentLevel (no per-level XP cap), up to level 50. Excess XP carries forward and lifetime XP continues accumulating at maximum level. Level 50 requires 172,500 lifetime XP. Never reset XP for a weekly or seasonal rollover. Store only lifetime XP; derive the level and progress toward the next level from the shared domain policy. The Career rewards header and Home shortcut display lifetime XP against the next cumulative level threshold, matching the reward path. Their progress bars still measure XP earned within the current level; the Career header also shows XP remaining to the next level.

| Eligible completed race fact | XP |
| --- | ---: |
| Finish | 25 |
| Competitive win | +25 |
| Competitive win on Hard | +50 |
| Finish without recovery | +15 |
| Beat personal ghost | +35 |
| Each newly unlocked mastery star | +250 |
| First completion of all five mastery stars | +500 |

The five permanent race mastery objectives are win a race, win on Hard, finish without recovery, beat your personal ghost, and win with all four cars. Win with four cars counts distinct chassis IDs, not finishes or garage builds. A single race may unlock multiple stars; subsequent races never grant the same mastery bonus again. Hard losses and solo time trials are not competitive wins. The ghost objective requires beating an existing personal best for the same layout, direction, car and lap count. A creator race also requires beating the selected creator.

## Verified Solo Drift

A verified Solo finish before the deadline with banked points can unlock multiple permanent stars.

| Objective | Server evidence |
| --- | --- |
| Finish | Finish with a positive score. |
| Skill | Bank a 2× combo. With fewer than three scoring bends across all laps, score a drift tick while crossing the line instead. |
| Clean | Stay inside the cones for the whole run without recovery. |
| Personal best | Beat an earlier verified Solo score in the same car. Ties never count. |
| Garage | Score in Blue, Red, Green and Yellow. |

The verifier reconstructs the skill and clean objectives from the replay. The client cannot submit those flags. A lower score can still complete either objective. The canonical Drift course includes geometry and rules and ignores cosmetic setup. Per-car targets span tuning changes. Solo awards only incremental mastery XP, 250 per new star and 500 once on reaching five. It pays no ordinary race or ghost XP.

Retain the greater of the existing star count, Solo objective count and verified Weekly Cup rank. A three-star Cup holder earns no additional XP until a fourth star is reached. Entries without Solo scores are Cup-only. Keep any previously paid car stars as a floor without inferring clean runs or combos. Keep the Cup comparison score separate from Solo bests when both exist. No backfill, reset or retroactive local credit is required.

The authenticated `driver-drift-start` route issues a short-lived ticket bound to the player, cone layout, rules, car and Drift build. `driver-drift-finish` accepts the ticket ID, geometry and applied input proof. The shared verifier replays the finish and checks timing. A conditional progress write consumes the ticket and stores the award and a bounded receipt history together. An identical retry returns the same receipt. A changed submission is rejected. Private tickets and receipt fingerprints stay out of the account response.

The client keeps an account-scoped pending finish separate from Career race finishes. It retries temporary conflicts and lost responses, clears acknowledged or definitively rejected submissions, and refreshes Career after confirmation. Offline play retains device bests and ghosts without granting XP. Deploy the API and its packaged verifier before the client.

## Level-up rewards (owner decision)

Each newly claimed driver level grants min(25, level × 5) random paint cans (level 1: 5, level 2: 10, level 3: 15). If one race crosses several levels, unlock every crossed level as a separate permanent entitlement. The career reward path presents claimed, claimable and locked nodes; players may claim unlocked levels individually in any order, without expiry. Use the existing server-side all-car random distribution, including the featured-car rarity boost at claim time. Race completion grants XP only. POST driver-claim accepts only a level, checks committed XP and records the claimed-level marker and exact paint delta in the same wallet transaction keyed by account and level. Retries return the original receipt. No inbox messages. Show an unclaimed reward indicator on Home and open the career path by tapping the level indicator. Reveal confirmed paints on claim and retain them in transaction history. Offline play cannot grant levels or cans.

## Online-only eligibility (owner decision)

Driver XP and XP-bearing mastery are available only for authenticated online play, including single-player races against AI and personal ghosts. Require an active account and online authorization at race start, and the same authenticated account and online submission at finish. Offline or signed-out races remain playable but award no XP or mastery; never retroactively credit them after reconnecting. If connectivity is lost at finish, show that no XP was awarded unless the server confirms an existing receipt for that same submission. An eligible finish captured while online is saved locally before submission, scoped to the same account, and retried with its original race ID until confirmed or definitively rejected. A finish observed offline is never queued. A pending finish blocks a new XP authorization on that device, while ordinary racing remains available. The server owns lifetime XP, mastery and award calculation; a cached level may be displayed offline as read-only, not advanced locally. The ordinary offline racing and quest policies are unaffected.

## Implemented foundation

The race session captures accepted manual and automatic player recovery in the live snapshot, reset for each run. The application fact adapter rejects abandoned/invalid/preview/nearby/boost runs, distinguishes personal ghosts from external ghosts and uses the existing course revision identity. No physics change.

The backend now persists lifetime progress in the existing account progress document. The start operation issues a single active authorization. Its lifetime is five times the server-derived minimum duration plus five minutes for countdown and submission, with a 30-minute floor and an eight-hour cap. A subsequent valid finish consumes the ticket, awards XP and stores the receipt in the same ETag-guarded account replacement. A new authorization supersedes the previous one. The last 32 receipts support idempotent retries with matching finish facts; a matching receipt returns the original award without granting XP again. Legacy receipts without finish details cannot be replayed. Consumed or superseded tickets cannot mint XP again. The mastery map is bounded at 4,096 course identities (up from 512), with an explicit storage-limit message. Existing mastery and repeatable XP are preserved at the limit; per-course storage remains a follow-up for an unlimited catalog. Existing quest, inventory and seasonal writes preserve the XP state; old accounts read zero without resetting data. The duration bound compares reported elapsed time with the server clock but is not server replay verification. Authenticated start, finish and receipt routes are registered. The existing server-side track-validator bundle validates geometry and derives course identity and length from the submitted track export.

Eligible authenticated runs hold the solo countdown while their start authorization is pending (using the existing WAIT presentation). A bounded request failure releases ordinary non-XP play; its original reason must survive the result screen. Account changes and rematches invalidate stale responses. No finish is submitted without a confirmed ticket and an online account. The cloud diagnostics identify Career start, finish, receipt and claim routes without logging request bodies or credentials. The API build loads the emitted validator and replay bundles in plain Node; canonical course identity is shared domain logic and must not import the Vite-only official course registry. Saved course hashes and scoring remain unchanged.

## Course eligibility and abuse prevention

Official, community and private custom courses are eligible on the same terms. Minimum (owner approved): 3,000 world units of compiled road centerline per circuit lap or point-to-point stage, computed from the server-resolved course geometry, not a client-reported length or total of multiple laps. Keep the existing 900-unit raceability minimum unchanged. Shorter courses remain playable but do not award XP or XP-bearing mastery. Show the eligibility reason before racing. All approved XP values remain unchanged; no daily XP cap for legitimate racing.

The server must resolve and freeze the exact validated course and race settings at authorization. Deduplicate mastery by canonical racing geometry/direction, independent of display name, author and local copy ID. Exact deduplication does not prevent deliberately edited near-duplicates; monitor repeated suspicious mastery awards and assess a similarity policy before valuable milestone rewards. Apply existing route/geometry bounds, rate limits, one-use account-bound authorization and atomic award receipts. For the first casual release, use a 10-second minimum and generous course-distance/lap duration bound, a rolling 2,000 repeatable XP/hour allowance (mastery bonuses excluded), and the single-use authorization. Client-reported win, recovery and personal-ghost facts are not independently verified; advanced proof and abuse detection are deferred by owner decision. Ranked replay verification remains unchanged. Never grant XP on raw submitted amounts or offline runs.

## Remaining integration gates

- Derive race facts from the real result and frozen race setup, including actual manual and automatic recoveries. Exclude abandoned, incomplete, owner Cup practice and boost-practice runs. Do not accept raw XP or client-selected mastery awards from the network.
- Implement the shared course eligibility threshold and trusted course resolution for official and user-created routes, plus the abuse controls above. Verify real courses around the threshold and ensure that editing/copying cannot trivially reissue mastery.
- Reuse account-scoped activity IDs and atomic receipt processing, with a bounded storage strategy for mastery. Keep XP out of the offline quest activity queue; it has different eligibility and retry rules. Define online race authorization, server receipt reconciliation, account ownership and old-client compatibility before enabling this policy. Existing progress must not be overwritten.
- Home displays the driver level and an accessible compact XP progress indicator beneath the brand, with the current track name as the only track summary. Use existing Liquid Glass actions for a progression detail modal, not a nested glass surface. Race results show confirmed awards and new mastery; avoid presenting unconfirmed server rewards as permanent. Track selection and race setup can display the same shared mastery state.
- Level-up paint rewards use the existing wallet ledger, receipt and reveal integration; additional cosmetic milestones require separate approval. No mechanical advantage, new currency, feature flag, or speculative level-100 reward ladder.
- Verify duplicate receipts, failed persistence, account switches, offline exclusion, ambiguous online receipt reconciliation, legacy accounts, one-time stars, excluded race modes and UI component states. Android portrait and landscape require visual review.

The draft includes scoring, recovery evidence, fact extraction and internal account storage operations. Authenticated driver-claim and its atomic wallet integration are implemented in the draft. Race authorization, finish and read-only receipt routes, client orchestration and result XP presentation are implemented on the branch and require CI and live integration verification. The draft includes the Career shortcut, Rewards and Mastery views, claim transport, exact paint reveal and reuse of the existing short Phaser fireworks scene. Career is a static Liquid Glass menu with a motorsport-style numbered reward path, no idle animation and no nested optical surfaces. The updated Career art direction uses road-like checkpoint markers, actual paint-can sprites, layered static artwork and bounded Phaser celebrations. Android visual verification is pending.

## Mastery recommendations

Mastery is a launchpad, not a full library browser. Show a single completed/eligible course count (e.g. 20 / 54 tracks mastered) with a small progress bar, and at most ten unfinished courses ranked by earned stars, then most recently edited course. Count unique raceable course identities with compiled length at least 3,000 units; locked inbox ghost copies are not independent Career courses. Fully mastered courses count toward the meter but never occupy a recommendation slot. Each recommendation includes the next achievable objective and an action opening ordinary Race Setup with a matching car, difficulty and mode/laps. Back returns to Career. If no personal ghost exists, first set a personal best. Show the four chassis with a gold star on each already-winning car; Race Setup uses the same marker alongside the existing ghost indicator, without removing ghost availability or locking the selection. Display only mastery XP that the suggested objective would actually unlock; intermediate chassis wins progress the objective without falsely promising a star. Store no extra mastery data for the UI. Eligibility uses cached per-track validation; measure first-open performance on large libraries before release.


## Arcade mastery presentation

All five existing permanent objectives remain unchanged. Race Setup displays five individually labeled gold/locked stars as static artwork on the map panel (not over the road geometry and not a nested glass lens); the four-car objective shows distinct chassis progress. Short and boost-practice courses show the existing eligibility limits instead of promising XP. Offline progress is read-only. Track Library and Career reuse the same compact star presentation; per-car badges remain separate from ghost availability. Results show only server-confirmed receipt awards, in a one-time staggered impact sequence (180 ms between stars, 480 ms each, maximum 1.2 seconds) with the existing preference-aware feedback cue, CSS sparks, skip and reduced-motion support. Late inventory refreshes must not replay the reveal; confirmed new-star counts are usable before refreshed objective states arrive. After inventory confirmation, show the next missing objective or full mastery and the actual personal ghost gap when applicable. Never invent time tiers or label an external ghost as a personal objective. No new reward or data schema, feature flag, physics change, or account entitlement mutation. The result panel is decorative dense content inside the existing shared Liquid Glass menu; only the skip action uses the existing button primitive. Device portrait/landscape and low-quality visual review remain required.

## Career progression revision (50 levels)

No database rewrite is required: level is derived from lifetime XP, not stored. All existing lifetime XP, mastery, paint balances, claimed-level IDs and receipt source IDs survive unchanged. The new curve applies retroactively from level 1. Existing players may display a lower driver level without losing lifetime XP or mastery. Previously claimed paint milestones remain permanently claimed even above the recalculated level; unclaimed milestones must reach the new threshold. No automatic wallet grants, XP compensation or double claims. Existing receipts without a driver reward policy retain their historical uncapped amounts; new receipts carry `driverLevels.policy: 2` and validate against the capped policy. Old unclaimed milestones use the new policy when claimed. Client and server must be released together using the existing mandatory update policy: older clients calculate the former level thresholds. Deploy the backend before publishing the updated clients and use the existing mandatory-update release policy. Rollback must retain both receipt readers and support already-claimed levels up to 50. No migration job or new flag.

Reaction unlocks in the separate reaction loadout change are scheduled at levels 5, 10, 15, 20, 25, 30, 35 and 40 (6,000 through 118,000 lifetime XP under the revised curve). Levels 45 and 50 are reserved for future cosmetics, not promised items.

## Permanent reaction unlocks

The original eight race reactions are free. Career levels 5, 10, 15, 20, 25, 30, 35 and 40 each unlock one permanent reaction automatically from committed lifetime XP, independently of the existing paint claim. Existing accounts retain all previously unlocked reactions. On the first server read of a legacy progress document, derive the former level from its unchanged XP and project `legacyReactionLevel`; persist it with the next ordinary account write, before new XP is earned. New progress starts with a zero legacy level. The marker is immutable thereafter and is included in the public snapshot; reaction ownership uses the higher of the new level and this grandfathered level, not the old XP formula for future earnings. Existing claimed-level IDs are validated against the higher of the current level and the legacy level. No new wallet entry, random roll or extra claim is needed. The shared catalog in `src/domain/progression/reactionLoadout.ts` owns unlock levels, labels and frame counts. The server is authoritative for the grandfathered entitlement. Levels 45 and 50 remain reserved for future rewards.

Garage > Reactions shows eight equipped slots and the complete collection. Select a slot, then an unlocked reaction to replace it (or swap if already equipped). The existing atomic preference repository stores the current account's device-local loadout; it is not a grant and is not synchronized between devices. Unavailable or different accounts see the free defaults. Locked saved IDs are replaced with unused free IDs when projected. Sending in nearby results and cloud ghost replies uses the equipped slots; the cloud reply API also checks the sender's committed XP and grandfathered reaction entitlement. Nearby peers cannot independently authenticate each other's Career XP. Receiving is never gated by ownership. Both updated clients bundle the complete reaction artwork. Clients predating these new IDs cannot render them, and their existing challenge decoder may reject those messages; coordinate the client rollout before enabling new reactions in production.

Winter Legends adds two independent, non-giftable reactions. Happy Santa unlocks when the server records pass enrollment. Cheeky Snowman unlocks at the tenth complete daily set. Both use the pass schedule for ownership checks in Garage and challenge replies, including after the season. Neither career XP nor saved slots unlocks them. The 384 × 384 WebP sheets in `src/assets/seasonal/winter-legends-2026/reactions/` use nine 128 px frames. Content Studio previews both as read-only bundled sheets.

Each Career source frame is 96 × 96 pixels, as in the original atlas. New nine-frame sheets are 288 × 288 WebP and sixteen-frame sheets are 384 × 384 WebP; all have alpha transparency and equal display size. Keep frame timing at 100ms and honor reduced motion. The original atlas and IDs remain unchanged. Garage previews are static unless hovered/focused. Asset files belong in `src/assets/ui/reactions/`.

Verification before release: cross-account preference isolation and persistence, exact XP boundaries, eight-slot swap/replacement, locked send rejection, receiving all sixteen IDs independent of ownership, asset alpha/dimensions, and mobile portrait/landscape Garage and large result animations. Review API/client compatibility and deployment sequencing before merging.

## Weekly World Cup XP

Starting with the nominal December 14, 2026 Cup identity, an authenticated accepted solo Weekly Cup publication grants 250 permanent Career XP once per account and Cup. A saved local result alone does not grant XP; publication before the effective close is required. Unlike ordinary race authorization, Cup eligibility follows the existing accepted Cup publication contract. Classic, Curated, custom, Nearby and private practice Cups are excluded.

At the existing authoritative Cup settlement, award only the difference between the confirmed completion XP and the final non-stacking total: Common 250, Rare 500, Super Rare 750, Legendary 1,000. Reuse the Racer Card placement policy (top three, top 5%, top 25%, everyone else; exact ties share rank). If the publication succeeded but the first XP write failed, settlement can recover the full total. Previous Cup identities are not backfilled. Withdrawal does not revoke committed XP or permit another completion grant; an eligible retained final result is required for the placement bonus. The casual Cup board is not independently replay-verified; the fixed weekly ceiling bounds this progression exposure. There is no extra repeatable race XP or mastery award from this policy.

The server stores a bounded permanent per-week receipt alongside the player's Career progress in the existing ETag-guarded account document. Settlement commits the receipt and the Racer Card in the same replacement, without coupling their entitlements. Preserve legacy reaction entitlement before adding XP. Old player documents need no migration. Rollback must preserve the receipt field and committed XP, not restore a writer that drops receipts. Deploy API before client. Publication acknowledgements expose confirmed completion XP (the total for the Cup, not a repeatable delta); older responses remain accepted. The Cup menu shows total XP by tier using its existing reward panel. Account progress is refreshed through the existing inventory sync.


## Ghost provenance and diagnostic history

The race session freezes the origin of the replay actually selected (personal,
creator, friend, weekly) when a run begins. The Career start authorization and
finish facts consume that origin rather than independently inferring it from
track ownership or replay format. Solo Ghost Race, Career and the results
Race Ghost action use the player's own replay. Beat Creator explicitly selects
the shared replay and its lap count for that setup. Changing cars returns to
personal selection. Retry and Race Again retain the opponent type. Inbox and
weekly races keep their assigned targets. Saved ghost keys remain unchanged.

For a creator race the session captures the player's matching best at start,
before a finish can replace it. Career credits a personal ghost win only if
the player beats both frozen times. The first recording sets a baseline.
Quests still compare against the opponent actually raced. Deploy the API
before the client so the server recognizes these dual wins. Legacy personal
replays need no added metadata. Career, Quests and results use the existing half-millisecond ghost
tie tolerance. No reward amounts, online authorization rules, or stored mastery
are reset.

New server receipts retain the existing 32-entry bound and add timestamp,
canonical course, car, mode, reported player and target times, replay origin
when supplied, accepted facts, before/after mastery objectives, ghost mastery
reason and XP breakdown (gross categories less hourly withholding). Old clients
and receipts remain compatible; absent evidence is not reconstructed. The client
also retains the last ten terminal Career attempts for the current account in
local diagnostic-only storage, including authorization/finish/refresh failures,
and exports those through Profile → Diagnostics. No credentials, account subject,
track content or ghost frames are exported. A failed diagnostic write is visible
in the report and cannot block the race or grant/replay XP. Deploy the API first
to ensure new clients receive the additional receipt fields.

## Durable Career finish recovery

A versioned per-account pending finish contains the complete request and is saved before the first network request. If storage fails, no finish is sent. A confirmed response or definitive validation rejection clears it; transient errors, including HTTP 426, retain it for bounded retry on startup, account restoration, return to Home and connectivity changes. No new authorization is issued on the same device while a finish is pending. The server still validates the active ticket and expiry before any new award; a matching retained receipt returns the original result. Account switches cannot send another account’s pending finish. Receipts remain bounded, and the single active server ticket can still be superseded by a start on another device. Deploy the API before the client and retain the pending record on rollback.

Browser tabs serialize recovery per pending key with Web Locks. When a lock is unavailable the data stays in place. When a retry finds malformed Career or Solo Drift data, it copies the original text into one of eight local recovery slots scoped to the account and mode. Identical backups are reused and distinct backups are retained. The active slot is released only after the backup has been read back and the pending text, account and session still match. A storage failure or an unsupported pending record or Drift proof version leaves the finish pending. Rehearsal retries use their isolated in-memory state. Local recovery does not submit the damaged record or award XP or mastery.
