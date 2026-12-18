# Admin gifting
Status: Phase 1 (domain catalog and mandatory policy); **no new grant, send or claim endpoint is enabled by this slice**.

## Contract
Every new reward or collectible must have an explicit gifting policy. Seasonal definitions implement the required `SeasonalFeature.gifting` property; the exhaustive `SeasonalFeatureAdapters` gifting projection in `src/domain/progression/giftCatalog.ts` requires a decision for every new feature kind. Non-seasonal kinds use the exhaustive source map and existing authoritative definitions. No separate hand-maintained admin list or arbitrary string entitlement. Competitive results, XP, trophies that attest to an achievement, and event mechanics are not gifts. If adding a reward outside the seasonal registry, extend the typed gift kind/source contract (or explicitly document why it is ineligible) and test it in the same PR.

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

## Future reward definition of done
Register the authoritative definition; explicitly select a gifting policy; implement the corresponding catalog, validation, ownership, grant, receipt, and reveal adapter for eligible kinds; test it. A new reward type is not complete if its gifting policy or adapter is missing. Do not introduce a second reward catalog or copy reveal markup. Extend the type coverage and tests rather than relaxing the existing checks.

## Rollback
Phase 1 is additive source metadata only: reverting it changes no stored data or player inventory. Later phases must preserve committed gift receipts and ownership on rollback and retain decode compatibility. Never revoke an already claimed gift as a side effect of retracting its message.
