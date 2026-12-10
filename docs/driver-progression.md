# Driver XP and track mastery

## Approved scoring foundation

Lifetime XP begins at zero, with driver level zero. The XP required to reach the next level is 500 × 2^currentLevel. Excess XP carries forward. Never reset XP for a weekly or seasonal rollover. Store only lifetime XP; derive the level and progress toward the next level from the shared domain policy.

| Eligible completed race fact | XP |
| --- | ---: |
| Finish | 25 |
| Competitive win | +25 |
| Competitive win on Hard | +50 |
| Finish without recovery | +15 |
| Beat personal ghost | +35 |
| Each newly unlocked mastery star | +250 |
| First completion of all five mastery stars | +500 |

The five permanent mastery objectives are win a race, win on Hard, finish without recovery, beat your personal ghost, and win with all four cars. Win with four cars counts distinct chassis IDs, not finishes or garage builds. A single race may unlock multiple stars; subsequent races never grant the same mastery bonus again. Hard losses and solo time trials are not competitive wins. Only a personal ghost counts for the ghost objective.

## Level-up rewards (owner decision)

Each new driver level grants level × 5 random paint cans (level 1: 5, level 2: 10, level 3: 15). If one race crosses several levels, unlock every crossed level as a separate permanent entitlement. The career reward path presents claimed, claimable and locked nodes; players may claim unlocked levels individually in any order, without expiry. Use the existing server-side all-car random distribution, including the featured-car rarity boost at claim time. Race completion grants XP only. POST driver-claim accepts only a level, checks committed XP and records the claimed-level marker and exact paint delta in the same wallet transaction keyed by account and level. Retries return the original receipt. No inbox messages. Show an unclaimed reward indicator on Home and open the career path by tapping the level indicator. Reveal confirmed paints on claim and retain them in transaction history. Offline play cannot grant levels or cans.

## Online-only eligibility (owner decision)

Driver XP and XP-bearing mastery are available only for authenticated online play, including single-player races against AI and personal ghosts. Require an active account and online authorization at race start, and the same authenticated account and online submission at finish. Offline or signed-out races remain playable but award no XP or mastery; never retroactively credit them after reconnecting. If connectivity is lost at finish, show that no XP was awarded unless the server confirms an existing receipt for that same submission. Retrying an ambiguous online submission may reconcile an already accepted receipt, but must not create a new award for an offline finish. The server owns lifetime XP, mastery and award calculation; a cached level may be displayed offline as read-only, not advanced locally. The ordinary offline racing and quest policies are unaffected.

## Implemented foundation

The race session captures accepted manual and automatic player recovery in the live snapshot, reset for each run. The application fact adapter rejects abandoned/invalid/preview/nearby/boost runs, distinguishes personal ghosts from external ghosts and uses the existing course revision identity. No physics change.

The backend now persists lifetime progress in the existing account progress document. An internal start operation issues a single active, 30-minute authorization; a subsequent valid finish consumes it, awards XP and stores the receipt in the same ETag-guarded account replacement. A new authorization supersedes the previous one. The last 32 receipts support read-only reconciliation; consumed or superseded tickets cannot mint XP again. The mastery map is bounded at 4,096 course identities (up from 512), with an explicit storage-limit message. Existing mastery and repeatable XP are preserved at the limit; per-course storage remains a follow-up for an unlimited catalog. Existing quest, inventory and seasonal writes preserve the XP state; old accounts read zero without resetting data. The duration bound compares reported elapsed time with the server clock but is not server replay verification. Authenticated start, finish and receipt routes are registered. The existing server-side track-validator bundle validates geometry and derives course identity and length from the submitted track export.

Eligible authenticated runs hold the solo countdown while their start authorization is pending (using the existing WAIT presentation). A bounded request failure releases ordinary non-XP play; its original reason must survive the result screen. Account changes and rematches invalidate stale responses. No finish is submitted without a confirmed ticket and an online account. The cloud diagnostics identify Career start, finish, receipt and claim routes without logging request bodies or credentials. The API build loads the emitted validator and replay bundles in plain Node; canonical course identity is shared domain logic and must not import the Vite-only official course registry. Saved course hashes and scoring remain unchanged.

## Course eligibility and abuse prevention

Official, community and private custom courses are eligible on the same terms. Minimum (owner approved): 3,000 world units of compiled road centerline per circuit lap or point-to-point stage, computed from the server-resolved course geometry, not a client-reported length or total of multiple laps. Keep the existing 900-unit raceability minimum unchanged. Shorter courses remain playable but do not award XP or XP-bearing mastery. Show the eligibility reason before racing. All approved XP values remain unchanged; no daily XP cap for legitimate racing.

The server must resolve and freeze the exact validated course and race settings at authorization. Deduplicate mastery by canonical racing geometry/direction, independent of display name, author and local copy ID. Exact deduplication does not prevent deliberately edited near-duplicates; monitor repeated suspicious mastery awards and assess a similarity policy before valuable milestone rewards. Apply existing route/geometry bounds, rate limits, one-use account-bound authorization and atomic award receipts. For the first casual release, use a 10-second minimum and generous course-distance/lap duration bound, a rolling 2,000 repeatable XP/hour allowance (mastery bonuses excluded), and the single-use authorization. Client-reported win, recovery and personal-ghost facts are not independently verified; advanced proof and abuse detection are deferred by owner decision. Ranked replay verification remains unchanged. Never grant XP on raw submitted amounts or offline runs.

## Remaining integration gates

- Derive race facts from the real result and frozen race setup, including actual manual and automatic recoveries. Exclude abandoned, incomplete, Feature Lab and boost-practice runs. Do not accept raw XP or client-selected mastery awards from the network.
- Implement the shared course eligibility threshold and trusted course resolution for official and user-created routes, plus the abuse controls above. Verify real courses around the threshold and ensure that editing/copying cannot trivially reissue mastery.
- Reuse account-scoped activity IDs and atomic receipt processing, with a bounded storage strategy for mastery. Keep XP out of the offline quest activity queue; it has different eligibility and retry rules. Define online race authorization, server receipt reconciliation, account ownership and old-client compatibility before enabling this policy. Existing progress must not be overwritten.
- Home displays the driver level and an accessible compact XP progress indicator beneath the brand, with the current track name as the only track summary. Use existing Liquid Glass actions for a progression detail modal, not a nested glass surface. Race results show confirmed awards and new mastery; avoid presenting unconfirmed server rewards as permanent. Track selection and race setup can display the same shared mastery state.
- Level-up paint rewards use the existing wallet ledger, receipt and reveal integration; additional cosmetic milestones require separate approval. No mechanical advantage, new currency, feature flag, or speculative level-100 reward ladder.
- Verify duplicate receipts, failed persistence, account switches, offline exclusion, ambiguous online receipt reconciliation, legacy accounts, one-time stars, excluded race modes and UI component states. Android portrait and landscape require visual review.

The draft includes scoring, recovery evidence, fact extraction and internal account storage operations. Authenticated driver-claim and its atomic wallet integration are implemented in the draft. Race authorization, finish and read-only receipt routes, client orchestration and result XP presentation are implemented on the branch and require CI and live integration verification. The draft includes the Career shortcut, Rewards and Mastery views, claim transport, exact paint reveal and reuse of the existing short Phaser fireworks scene. Career is a static Liquid Glass menu with a motorsport-style numbered reward path, no idle animation and no nested optical surfaces. The updated Career art direction uses road-like checkpoint markers, actual paint-can sprites, layered static artwork and bounded Phaser celebrations. Android visual verification is pending.

## Mastery recommendations

Mastery is a launchpad, not a full library browser. Show a single completed/eligible course count (e.g. 20 / 54 tracks mastered) with a small progress bar, and at most ten unfinished courses ranked by earned stars, then most recently edited course. Count unique raceable course identities with compiled length at least 3,000 units; locked inbox ghost copies are not independent Career courses. Fully mastered courses count toward the meter but never occupy a recommendation slot. Each recommendation includes the next achievable objective and an action opening ordinary Race Setup with a matching car, difficulty and mode/laps. Back returns to Career. If no personal ghost exists, first set a personal best. Show the four chassis with a gold star on each already-winning car; Race Setup uses the same marker alongside the existing ghost indicator, without removing ghost availability or locking the selection. Display only mastery XP that the suggested objective would actually unlock; intermediate chassis wins progress the objective without falsely promising a star. Store no extra mastery data for the UI. Eligibility uses cached per-track validation; measure first-open performance on large libraries before release.
