# Reward provenance and owner season rehearsals

## Phase 1 — committed reward sources

Keep the existing authoritative grant services, receipt IDs, inventory and paint
ledger. New Season Pass entitlements, configured seasonal quest outfits and Cup card/XP/explicit extra-skin awards
write immutable `reward-provenance` documents in the existing players
container (/userId), atomically with the original progress mutation and its
existing activity/proof fence. A conditional retry cannot double-award or
create duplicate provenance. A card's canonical entitlement also unlocks its
associated avatar; do not count the same ownership again as an outfit. A spin
right is an entitlement, not a paint can: its redemption uses the existing
paint receipt.

The common record contains source type and identity, optional season identity,
the exact item identities and positive quantities, server grant time, player,
and an explicit production or test scope (test scope requires a run ID).
The source identity, user and scope determine the immutable document ID. Cup
season attribution uses nominal championship membership, not delivery time or
the season in which the owner happens to reconcile a receipt. Existing paint
transactions and claimed cosmetic gift receipts are normalized on read, without
duplicate writes. Preserve original authorizations and receipts.

Owner-only reward provenance reads are partition scoped, paginated and bound to
the requested player and optional season. They must never invent historical
acquisition dates, infer a historical skin, or represent a purchased/gifted
item as a competitive achievement. Coverage is forward-only for newly recorded
Season Pass slots, configured quest outfits and Cup grants; historical valid paint and claimed cosmetic
gift receipts remain queryable. Existing progress and inventory remain
authoritative for all gameplay and ownership. The authenticated player progression-history read also projects the earliest recorded Season Pass card grant time for each currently owned season card, scoped to the production account or the active rehearsal run. The Collection uses that timestamp in UTC, with an explicit December 2026 legacy display fallback when the receipt is absent. The fallback is presentation only, never stored as provenance. No data migration or new
container is required. No new grant authority or billing behavior is enabled.
Open Players, look up the exact account ID, and expand Reward provenance to
filter all sources or Winter Legends, page recorded rewards, and explicitly
include test grants. Name lookups do not disclose the resolved account ID.

## Phase 2 — full owner rehearsal

The owner opens Winter Legends before public launch and selects **Start rehearsal** in the actual in-game pass. The regular authenticated identity remains unchanged, but scoped gameplay uses a private same-partition run with a disposable copy of the starting inventory. Each explicit Advance level command grants the real next slot on both lanes without fabricating an activity. Normal casual daily quests, Career race receipts, and verified private season Cup completions can earn credits and the normal rewards. Eligible active live-event claims and configured seasonal quest rewards also use the same production transitions within the private run. Unrelated future events are not activated. The run can be closed manually and cannot be accessed or mutated at the published opening instant. Real public boards, competitive podium awards, social writes, personal cloud backup and live reward reconciliation stay outside the rehearsal. Test grant provenance remains separately labeled for owner history while the disposable inventory and receipts expire. No new database container is required. Winter's founder rewards remain free; the verified owner premium policy is separate from future purchase verification.

Home defers automatic player-name registration and pending starter-avatar import while a rehearsal is active. Both resume on the live account after close or expiry. Choosing a new player name during rehearsal preserves the draft in the dialog and requires leaving rehearsal before saving. The public Home announcement still follows the scheduled launch window.

Scope is explicit in `trackforge/rehearsal/{runId}/...` paths, rather than an implicit account-wide time change. Old or expired requests never fall through to live APIs. Only the accepted owner run may read upcoming published season Cup content or finish its private verified attempts.

The owner requested real game access before the public season, an Advance
level control, future Premium entitlement independent of purchase, and
discarding all rehearsal rewards at launch. Do not implement this by changing
the global season clock, forging quest dates or competition results, deleting
live paint transactions, or adding an unconditional client entitlement.

- Keep the authenticated player identity. Create a server-authorized,
  session-scoped rehearsal progress and wallet overlay with its own run ID,
  scoped receipts and separate provenance. Never copy the overlay into live
  ownership. Test spends cannot consume live paint, and public profile,
  leaderboards, gifts and analytics must not read rehearsal ownership.
- Keep production grant code and replay verification authoritative. Scope
  gameplay activity, Cup proof, settlement, reward recovery and client
  snapshots to the accepted rehearsal run; private Cup results cannot publish
  onto the live board. Reuse the actual pass UI, reward reveal and spin paths.
  Admin advancement is explicit bounded administrative evidence, not
  fabricated quests or Cup finishes. Existing local Season Studio simulation
  remains non-persistent.
- Authorize every command using the verified owner game identity and registered
  account binding; never trust a client-supplied subject, date or premium flag.
  A future paid lane must have a real server entitlement verifier; the verified
  owner's entitlement is a separate policy, not a fake purchase receipt.
  Winter's two lanes remain free.
- Bind scoped requests, async proof jobs and idempotency to the run ID and
  generation. An atomic expiry/closure fence at official launch rejects stale
  test writes. Cleanup removes only the closed run; never reverse live wallet
  transactions or delete legitimate ownership. Clear the client cache and
  pending test actions on close or account switch.
- Release only as a complete vertical slice: real gameplay credit and
  progression, advance-level command, both lanes, paint spin/spend, equip and
  reset; verify unauthorized access, concurrency, retry, account deletion,
  expiry, protection of live balance/ownership, and no public data leakage.
  Use focused component and API tests and verify the normal APK on phone.

## Shop wallet reconciliation

Claimed Shop coin gifts contribute their issued quantity to the player's
reconstructed wallet balance. Conversion credits and gifted credits are
reported separately. Each gift is identified by its committed receipt ID.
New coin claims record their wallet revision in the same transaction, so
reconciliation can order them between purchases and conversions. Older coin
claims still count toward balance, with sequence diagnostics reported as
unknown when a revision is missing.

## Analytics follow-up

Project immutable production provenance and normalized paint/gift receipts into
the existing analytics store. Exclude test runs from live counts; distinguish
earned spin rights from claimed paints, nominal membership from grant time,
and grant count from distinct players owning an item. Label coverage gaps
rather than extrapolating older grants. Measure RU per query and change-feed
projection before expanding the report. Add season/Cup player drill-down and
source/rarity breakdown using the existing mobile-first dashboard controls.
