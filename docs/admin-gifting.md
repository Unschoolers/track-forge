# Admin gifting
Status: Phases 1–4 include the typed catalog, receipt stores and authenticated endpoints, admin composer/history, game inbox claims and shared reward presentation. Phase 5 verification remains required before deployment.

## Contract
Every new reward or collectible must have an explicit gifting policy. Seasonal definitions implement the required `SeasonalFeature.gifting` property; the exhaustive `SeasonalFeatureAdapters` gifting projection in `src/domain/progression/giftCatalog.ts` requires a decision for every new feature kind. Non-seasonal kinds use the exhaustive source map and existing authoritative definitions. No separate hand-maintained admin list or arbitrary string entitlement. Competitive results, XP, trophies that attest to an achievement, and event mechanics are not gifts. Seasonal home backgrounds have a typed not-giftable policy: they are granted only through the free welcome or an authoritative pass reward, not an individual admin gift. If adding a reward outside the seasonal registry, extend the typed gift kind/source contract (or explicitly document why it is ineligible) and test it in the same PR.

- `available`: a catalog candidate that does not require seasonal release approval; server authorization and ownership/inventory checks still apply.
- `after-release`: candidate only. Server must verify release independently of bundled art, client time, and preview access. Unknown release status denies sending.
- `not-giftable`: no candidate. Event definitions are not themselves collectible; their reward definitions own gifting.

The shared `GiftableReward` descriptor is identity and availability policy only, not grant authority. Vehicle skins and cards use their registered IDs; configured seasonal avatars use their existing outfit IDs. Paint and career reactions use production definitions. Random spray cans are a separate reward kind. No gameplay, persistence, wire, preview or release behavior is changed in Phase 1.

## Delivery phases
1. **Domain (this slice):** mandatory typed policy, catalog derived from definitions, exhaustive adapters, focused tests. No actual gifting enabled.
2. **Backend:** add a typed server-owned grant adapter per gift kind; use existing player partition, deletion fence, owner authentication, ETag-protected receipt/progress transaction and existing paint ledger. A stable gift ID binds recipient and immutable reward; retry returns the same receipt. Distinguish issued, claimed, revoked and expired. Validate target, type, registered ID, release, quantity and ownership on the server; never accept arbitrary client reward fields. No grant for duplicate unique collectibles, no fabricated Cup/quest achievement. Extend giftable card provenance, avatar/equip and reaction ownership independently of competitive XP or rank. Preserve existing records, old client decoding and account deletion. Reuse the existing storage and audit mechanisms; do not add infrastructure or a feature flag without product approval.
3. **Admin:** Players → Send gift with exact recipient, searchable registered catalog, artwork/rarity preview, quantity where applicable, optional message, explicit review and confirmation. Show already-owned/unreleased restrictions and send/claim history. Reuse Liquid Glass controls and shared reward artwork. Owner-only server validation remains authoritative.
4. **Game:** typed inbox event, explicit claim, server-returned committed receipt, existing shared reveal and inventory refresh. Support individual and bulk claims without changing unrelated read state. Use protocol opt-in for old APK compatibility; deploy API first. Keep unreleased cosmetics hidden in player-facing UI.
5. **Verification:** authorization, deletion fence, release restriction, concurrent and retried claim, immutable payload, duplicate ownership, audit and account isolation; verify gifted cards do not create Cup results or XP and gifted reactions do not grant levels. Component tests for admin confirmation, inbox/reveal and equipment. Run mandatory standards/CI and mobile smoke before release.

## Phase 2a: vehicle gift transaction

The first server-side slice supports a single registered vehicle skin. The issuer must supply a stable 32-hex request key and the nominal week of the matching released Cup. Release proof requires a persisted matching selected manifest, plus frozen finalization past the grace period or a closed legacy archive beyond the effective closed-week boundary. Missing, unfinished or mismatched evidence fails closed. Bundled art and preview access never authorize an award. This deliberately may reject legacy releases with no retained archive; do not guess from local dates.

A permanent `vehicle-gift` document in the recipient's existing `players` partition holds immutable reward identity, release revision, issuance/expiry dates and claim status. The request key is scoped to the recipient. Retrying issuance with changed reward data returns conflict. Issuance requires initialized progress, existing owner authorization at the future route boundary, and a same-partition account-deletion marker/ETag fence. No direct client grant route is registered. The claim command requires the authenticated recipient at the future route boundary; it conditionally patches both the gift receipt and the existing progress document in one transaction. If the player has acquired the skin meanwhile, the receipt records `already-owned` and preserves equipment. Repeated claims return the original result. The 90-day claim window uses existing inbox retention; receipts are retained until account erasure. No paint, rank, XP or other progress changes. Expiry is derived from the timestamp. Revocation, inbox projection, owner audit presentation, and other reward adapters remain follow-up work. The existing account purge drains the entire player partition, including gifts.

## Phase 2b: shared cosmetic transaction and outfit gifts

`CosmeticGiftAdapter<Request, Receipt>` now owns identity, decoding, release authorization, ownership and permitted grant patches. `cosmeticGiftStore` shares the retry, ETag, deletion fence, claim-window and atomic receipt behavior for vehicle and outfit gifts. Only the narrowly reviewed adapter modules import the existing grant primitives; the common transaction cannot patch Cup results, XP or race receipts.

Cards require an actual matching released Cup manifest for the car; all registered rarities use their authoritative card IDs. Seasonal avatars require an exact server-configured event and matching outfit ID after the event ends. Missing/removed configuration denies new issuance. The client cannot choose the rarity metadata. Retired participation IDs, legacy aliases, card IDs masquerading as seasonal avatars, stock and vehicle skin IDs are rejected. Gifts use the existing owned outfit list and additive `giftedAvatarRewards` metadata, projected through the compatible existing `avatarRewards` response. A separate permanent outfit gift receipt records source kind, reward identity and immutable release evidence. Never fabricate a `RacerCardAward`, Cup week placement or seasonal quest completion for a gift. A later earned card remains a genuine independent competitive result. Unrelated progress writes preserve the new metadata. The future collection/reveal slice must expose gifted cards as gifts (not world rank), including Legendary cards; older clients may show them only as existing owned outfits. No client wire schema changes are introduced in this slice.

## Phase 2c: career reactions and paint

All registered production career reactions are already released and therefore have the `available` gifting policy; their XP milestones remain unchanged for normal earning. A gift adds an independent, strictly validated `giftedReactionIds` entitlement to existing driver progression (initializing a zero-XP driver snapshot only if absent), preserves all earned levels, mastery, receipts and rate limits, and is projected through the existing compatible driver progress response. The shared ownership check applies to selection, loadout, career display and server-authorized social replies. Existing versions ignore the new optional field; do not expose gifting until compatible player UI is ready.

Specified paint gifts require a registered color and an integer quantity from 1–100; random spray gifts require only a quantity in the same range. The server selects random colors at issuance using the existing announcement drop distribution, persists the exact positive delta with the immutable receipt, and never rerolls it during claims or retries. Claims lazily initialize the existing paint ledger only after checking the gift and its claim window. Gift status, wallet projection and the existing `inbox-gift` ledger transaction with `admin-gift:<key>` source commit in the same owner-partition batch. Audit validation recognizes the source without introducing an unknown transaction type to older history decoders.

`giftTransactionStore` shares identity, issuance, retry, deletion and receipt handling across adapters. Cosmetic grants use the narrower patch facade; paint uses the existing ledger transaction builder. All families use a single permanent `gift:<key>` document key in the recipient's partition so a concurrent request with a changed family or reward cannot create another grant. No historical production gift migration is needed: these backend paths have never had registered HTTP routes. Gift requests remain immutable; the concrete kind is validated before interpreting any kind-specific fields.

Cup release evidence now also recognizes a fully frozen matching early closure past the settlement grace window; pending, mismatched or unresolved result mutation remains ineligible.

## Phase 2d: authenticated API and history

The API reuses the existing owner-only admin session and exact Pages origin, plus the normal game account authentication/current-client/account-deletion rules. No feature flag, new infrastructure, cross-account scan or unauthenticated grant path is introduced. All commands operate on the recipient's existing player partition.

- `POST /api/trackforge/admin/players` adds a `giftRecipientToken` binding the selected immutable subject. Name lookup still does not return the underlying numeric account ID. The token is a domain-separated fingerprint, not an authentication credential or permission. The admin must submit the original lookup and token; the server resolves the name again and rejects a changed mapping. A retry cannot redirect a gift if a name is reassigned.
- `POST /api/trackforge/admin/gifts` expects `recipient: { mode: 'name' | 'id', value, token }` plus exactly one action: `{ action: 'issue', gift }`, `{ action: 'revoke', key }`, or `{ action: 'history', cursor? }`. Issue requires a 32-hex key and typed reward fields: vehicle-skin uses skinId/releaseWeek; racer-card and avatar use rewardId/release; reaction uses reactionId; paint-can uses color/quantity; random-spray-can uses quantity. An optional trimmed message of 1–500 characters is part of immutable issuance. The server rejects unknown fields and never trusts client-provided rarity, quantity delta, ownership, status or release evidence.
- `GET /api/trackforge/admin/gift-catalog?beforeWeek=...` returns definition candidates and separately verified release sources in four nominal-Cup-week pages, including only matching frozen/archived Cup evidence and ended configured seasonal avatars. Missing release proof means no released entry; unexpected database failures remain observable. The catalog is read-only and issuance revalidates authority.
- `GET /api/trackforge/gifts?v=1&cursor=...` lists the authenticated recipient's own gift history; `POST /api/trackforge/gifts?v=1` accepts exactly `{ key }` and returns the committed public gift. This is an opt-in protocol, not a feature flag. The legacy announcements inbox and its claim response remain untouched. New clients will integrate the dedicated gift feed into their existing inbox and shared reward reveal.
- Mutations return `{ gift }`; history returns `{ items, nextCursor? }` with at most 25 items per page, newest first, using a bounded owner-scoped continuation cursor that preserves equal-timestamp page boundaries. Public DTOs explicitly allowlist reward identity, display metadata, status, timestamps and optional message. They never return Cosmos metadata, recipient account IDs or release evidence digests; random paint selection becomes visible only after a successful claim. Expiry is derived at read time. Account deletion still drains the same owner partition.
- Revocation applies only to an unexpired issued receipt. The conditional receipt status transition, progress ETag and deletion fence arbitrate claim versus revoke without modifying ownership or wallet. A repeated revocation returns the original revoked receipt, and a revoked claim is gone. A claimed or already-owned receipt cannot be revoked. A recipient who independently earned a pending collectible retains it. Expired receipts remain historical rather than being mutated or deleted.

The API supports single-gift send, list, claim and revoke. The first player history page includes a pending count computed from unexpired issued receipts in the authenticated player partition. The home badge does not traverse permanent history or poll during play.

## Phases 3–4: Admin and game UI

Players shows the selected recipient, released reward catalog, review and explicit confirmation. Retries reuse the same immutable request key; abandoning an uncertain send warns of possible duplication. History identifies the reward and supports confirmed revocation. A successful receipt remains successful if the history refresh fails. Quantity applies to paint and Shop coins. Unreleased rewards are omitted. Unique rewards already owned in the player lookup snapshot are disabled; paint remains stackable. The server revalidates the current ownership and release restrictions at issuance and claim. Released configured avatars include server-derived display label and rarity for shared artwork preview; unknown rarity is not fabricated.

The game's gift disclosure stays compact when empty and opens for pending gifts; history is opt-in. Individual and bulk claims preserve unrelated inbox read state. The committed receipt drives shared reward reveals with actual rarity and paint results, including partial bulk results and already-owned status. Inventory refresh failure after commit is reported separately from claim failure, and account-scoped overlay reuse preserves the reveal through ordinary refresh-induced renders. Gifted racer cards without competitive receipts appear in Collection with gifted provenance and no fabricated rank. Seasonal avatar provenance remains merged in the compatible projection.

Deploy the API before compatible clients. Verify 320px portrait and short landscape, touch/focus, artwork and material fallbacks, real API smoke and all CI gates before production. No new feature flag.

Confirmed Shop gifts keep their original command in the current browser tab until the owner verifies the receipt or explicitly abandons the review. After a reload, a new authorized lookup of the same immutable recipient restores the review and requires another click to retry. The tab stores the command under a digest of the recipient binding, with no raw lookup token or account identifier.

## Shop gifts and versioned history

Deploy the API with both gift contract versions before updating Race Control and
the game. Set the query parameter `v=2` on the admin catalog, dispatch, history
and provenance requests and on player gift requests. Keep each cursor with the
version that issued it. Older clients continue to receive their original reward
kinds and pending counts.

- A `shop-coins` gift has a whole quantity from 1 through 1,000. A claim credits
  the same wallet used by the Shop and writes its revision to the gift receipt.
- A `shop-cosmetic` gift has a `shopKey` with one car and one item. The operator
  must select a live listing. A later unpublish preserves the issued gift. Claiming
  an already purchased item records the existing ownership without a second grant.
- An expired or revoked v2 claim responds with HTTP 404. HTTP 410 continues to
  identify an account being deleted. Inspect the gift history before resending an
  uncertain grant. No gift converts paint or equips an item.

## Future reward definition of done
Register the authoritative definition; explicitly select a gifting policy; implement the corresponding catalog, validation, ownership, grant, receipt, and reveal adapter for eligible kinds; test it. A new reward type is not complete if its gifting policy or adapter is missing. Do not introduce a second reward catalog or copy reveal markup. Extend the type coverage and tests rather than relaxing the existing checks.

## Rollback
Phase 1 is additive source metadata only: reverting it changes no stored data or player inventory. Later phases must preserve committed gift receipts and ownership on rollback and retain decode compatibility. Never revoke an already claimed gift as a side effect of retracting its message.

Free starter profile avatars are always available to all players, not gifts or collectible entitlements. Gifting a collectible retains the existing grant and provenance rules; the eligible portrait becomes an independent profile choice.

New Light trails items are ordinary per-car Shop cosmetic gifts: they must be
published at dispatch, ownership is independent of equipment, and no new reward
kind is required. Updated game clients opt in with `X-TrackForge-Shop: 2`. Older
v2 clients see and can claim other Shop gifts, but trail gifts are excluded from
history and pending counts until those clients update.
