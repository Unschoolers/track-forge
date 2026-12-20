# Season Studio decisions

**Outcome** — The owner can prepare the next Track Forge season on a phone, leave the app and have it launch on time. Once compatible clients are installed, a new season made from supported assets and mechanics needs no new build. This is a design for future development.

**Baseline** — [#1087](https://github.com/Unschoolers/track-forge/pull/1087) introduced mixed pass progress, standings and analytics. [#1088](https://github.com/Unschoolers/track-forge/pull/1088) introduced separate card sources, revision-checked framing and personal Home placement. Reuse both. The current game still has one bundled Winter Legends definition, historical spin keys and a local simulator.

## Owner workflow

1. **Library.** Expand the active season with dates, Cup count, enrollment, completion, average level and a link to Analytics. Show upcoming drafts with progress and missing items. Collapse archives. Offer Manage, Simulate and Duplicate.
2. **Duplicate.** Create a new private identity. Copy layout, both track settings, ordinary spin slots and reusable styling. Clear collectibles, their placement overrides, the collectible welcome slot, previous Cup bindings, player state, approvals and grants. Suggest the next available Cup. Treat all copied branding as editable. Show an explicit reset summary. Keep the source unchanged.
3. **Manage.** Use a checklist with links to the first problem. Cover schedule, theme, sound, rewards, championship, banner, simulation and analytics. Keep Save draft, Preview and Schedule or Publish within reach. Incomplete drafts are valid. Only scheduling and publishing require a complete, valid season.
4. **Calendar.** Choose a starting Cup and a custom number of consecutive Cup windows, default four. Derive effective UTC dates, show local time too and warn about gaps. Prevent overlaps and unreachable passes. When a Cup advances early, show the affected seasons, time lost, alternatives and remaining earning opportunities before the owner commits. Never silently shorten a live season.
5. **Rewards.** Show the separate first-activity welcome slot and 20 levels. The primary track is free. Track two is free, premium or disabled. Both Winter tracks stay free. Support timeline and compact modes over the same assignments, tap-to-pick, swap, fill empty level slots with spins, filters and distribution totals. Each enabled slot supports the same validated set of reward kinds. Show missing slots and incomplete assets separately.
6. **Assets.** Choose existing assets or create one inline through Content Studio. Return to the same slot. Filter by type, rarity, availability, season or Cup restrictions, prior use, draft state and assignment. Retain provenance. Keep published card art and framing separate from the player's transparent Home cutout and device placement. No pass reward fabricates a Cup finish.
7. **Theme.** Logo, banner, backgrounds, card scenes, accents, particles, music, event sounds, reveal styling and Home decorations are configurable. Reuse existing reveal behavior. Provide sound packs and per-event auditions so no sound production is required. Music comes from the owner or the existing library. Respect mute, independent volumes, foregrounding, reduced motion and low graphics settings.
8. **Simulate.** Preview the actual banner, Home, pass, quests, wheel, card reveal, Collection and championship. Include late join, missed days, Cup-only progress, the final day and expiry. Preview never grants items, publishes assets or writes player data.
9. **Schedule once.** Select exact asset versions, including valid private drafts. Show an optional review of content, distribution, timing and warnings. Scheduling authorizes automatic publication of those versions with the season. No second prompt, open browser or online owner is required. Retain revision history and provide retry, cancellation and actionable failure details.
10. **Manage live changes.** Show the affected players and awards before confirming a replacement. Keep every original item and grant each eligible replacement once, including for players whose earlier evidence settles late. Retain an audit history. Visual edits alone issue no awards. A rollback never removes earned items.

## Rules carried forward

One level per UTC date after any three distinct daily quests. All five keep their existing ten-can bonus. The separate Weekly-only objective grants one additional level per distinct eligible verified solo Cup. Combined progress stops at 20. Count the best three championship results with 25/18/15/12/10/8/6/4/2/1 points, counted-finish tie breaks and shared ranks. Keep verified Cup XP, rewards, player eligibility and standings independent of administrative compensation.

## Proposed operating defaults

- Preserve Winter's exact reward identities and track keys. Copying its layout initially keeps 30 spins, clears ten collectible level slots and clears the separate welcome item. Count 40 enabled slots for two tracks or 20 for one. Keep disabled-track contents private and inert. Require a welcome reward separately.
- Proposed handling for an unusually long Cup crossing two seasons is one credit overall. The first qualifying verified finish selects its season by trusted admission time. A second finish in the same Cup cannot earn another pass level. Preserve weekly XP independently.
- Use whole Cup windows for the duration picker. Keep a distinction between a fixed championship roster and the existing acceptance-time pass rule. A shorter championship counts at most three available results. Give players a clear warning if daily play alone cannot finish the pass. Treat single-UTC-date fragments as a risk, not a promise that all quests fit.
- Draft Premium settings and rehearse them locally. Block public premium access until the server can verify entitlement. Payments, new progression formulas, bespoke quest types and new gameplay mechanics are deferred. An unsupported reward kind must be unavailable until its complete ownership, inventory, preview and receipt paths exist.
- Seed the new workflow from Winter without cloning any player's history. Use existing aggregate reports where possible. Show an unavailable count as unknown. Keep unsupported live filtering and backfills out of the race path.

[Parallel delivery plan](../plans/2026-12-20-season-studio.md)
