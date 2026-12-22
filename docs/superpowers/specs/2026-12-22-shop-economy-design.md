# Wheeligans shop and Super Rare exchange

Design for review · 22 December 2026 · [Parallel delivery plan](../plans/2026-12-22-shop-economy.md)

## What a player gains

A player can turn surplus Super Rare (SR) cans into coins, see a cosmetic on their own car, drive it before spending, then keep it for that car. Body color, finish, underglow, tire marks and smoke are independent. Every purchase is cosmetic. All four cars keep their existing handling and competitive rules.

## Approaches and choices

| Decision | Chosen approach | Tradeoff |
| --- | --- | --- |
| Ownership | One wallet per player. Permanent unlocks per car and cosmetic. | A finish works with every eligible color on the car. A player who changes cars earns it again. A global unlock would exhaust the catalog sooner. |
| Progression | Sell only excess cans of an already owned SR color. Keep lower-tier trades. | This protects collection progress and makes the shop an endgame goal. Selling any can would allow earlier purchases at the cost of paint progress. |
| Trying items | Static Garage preview and optional playable trial with one unowned item. | Driving shows the reflections and trails. It requires an isolated race. Multi-item previews and bundles are deferred. |
| Merchandising | One storefront with featured items, discounts, car selector and categories. Shop Studio manages existing definitions. | Operators can update offers between releases. New renderers still ship with the game. |
| Presentation | Skippable vehicle reveal after a confirmed purchase. Full Nearby appearance. | More expressive than a toast. Requires motion, sound, frame pacing and compatibility checks. |

## Launch catalog

The same starting prices apply to each car. Matte is the standard, free finish. Standard tire marks and smoke remain available. Neon defaults to off.

| Per-car unlock | Coins | Spare SR at the initial rate |
| --- | ---: | ---: |
| Tire streaks | 100 | 20 |
| Drift smoke | 100 | 20 |
| Neon underglow | 100 | 20 |
| Metallic | 200 | 40 |
| Chrome | 200 | 40 |
| Pearlescent | 300 | 60 |
| All six for one car | 1,000 | 200 |
| All 24 across four cars | 4,000 | 800 |

- Equip one finish at a time on factory paint or any color owned for that car. Keep existing skin compatibility, including fixed artwork such as the Sleigh. Preserve selections when a body cannot show the finish. Explain the limitation and offer a compatible body preview.
- Each of the three effects gets its own color from the union of unlocked paint colors across the garage. Factory paint alone contributes no swatch. Gold unlocked on Red enables gold effects on Blue if Blue owns those effects. It does not unlock gold body paint on Blue.
- Rarity still determines paint drops, unlock cost and progression. Remove all automatic paint-driven metallic, neon and glitter together when the first replacements go on sale. Keep independent Legendary skin effects. Preserve paint choices, inventories, skins and progress. Everyone starts with zero shop coins and no shop cosmetics, with no compensation or automatic sale. Existing eligible surplus is immediately exchangeable. Never rerun initialization over a real wallet.
- Guests with a game account have the same shop, conversion, trial and equipment rights. Explain the existing 30-day inactivity expiry and how to secure the account. Follow existing profile-selection and deletion rules. Linking the same identity retains its wallet. Selecting another profile never merges balances.
- No real-money purchases, billing SDK, coin packs, payment controls, player transfers, bundles, boost trails, new paint tier or performance changes. If paid sales are added later, only registered accounts can buy coins and they need no SR milestone. No paid path ships here.

## From browsing to ownership

1. Open the same storefront from Home or Garage. Preserve the Garage car and return context. Show the balance, rates, current price, availability, ownership and which car will receive the item. Keep permanent items usable in Garage even when their listing disappears.
2. Preview one unowned item alongside current owned equipment. Selecting another replaces the trial item. Try it on a dedicated short course with braking, a drift corner and changing headings. Exit or finish back to the same selection. No entry costs, XP, quest progress, claims, records, ghosts, challenge replies, Cup attempts, competitive results, saved builds or monetizable playtime. A public trial can use only a currently available compatible item, including the two published previews before sales start. Use an earned color for an effect. If none is available, display the paint requirement and keep the Metallic trial accessible. Owner-only draft skin previews keep their own authorization.
3. In My Paints, retain the current ten-for-one adjacent rarity exchange for owned source colors. Add a separate SR sale with a quantity selector, Max, exact return and confirmation. Rate starts at **5 coins per eligible SR can**. Each SR color still costs 15 matching cans to unlock. A locked stack of 30 cannot be sold. After unlocking it the remaining 15 can be sold.
4. At checkout show the item, car, current price, balance, precise SR quantities by color, coins added and final change. If the balance is short, offer exactly the minimum number of eligible cans. Explicit confirmation commits the sale and purchase together. Never convert silently. For 150 coins and a 200-coin finish, ten cans cover the gap. For 153 coins, ten cans leave three coins. Insufficient combined value changes nothing.
5. After a confirmed purchase, darken the Garage, rotate the selected car under moving spotlights, show the new finish or effect, use bounded particles and a dedicated sound respecting audio preferences. Tap skips to the owned result with **Equip now** and **Done**. Reduced motion goes straight to the result. A confirmed purchase survives interruption. Retrying a receipt never spends twice or replays a completed celebration.
6. Nearby players see each other's equipped cosmetics. Lower opponent particle density within mobile budgets. Resend appearance on readiness and rematch, preserve host rules, and keep ghosts neutral gray without effects. Race timing, input, AI, records, collisions and replay identity remain unchanged.

## Race Control

- Authorized operators can change the global coin yield per eligible SR, individual listing prices, publication, featured status, UTC availability, and a scheduled discount. Shop Studio previews use the same definitions, appearance and price calculation as players. Edits need no APK. A preview has no production writes. Unpublishing prevents new purchases and leaves all existing grants intact.
- Use the existing owner gifting system for coins and exact car plus cosmetic grants. Use typed policies, delivery, claim, history, expiry, revocation and duplicate handling. Preserve source identity and separate gifted coins from conversions. No player gifting.
- Show earned, admin-granted and spent coins separately, outstanding balances, eligible SR stock by player distribution, purchase counts by item and car, and time to first purchase. Separate current stock from grants over time. Exclude rehearsals, imported balances and retries from earnings. Never infer individual eligibility from aggregate paint counts.

## Proposed engineering defaults

These resolve operational details left open during brainstorming.

- Use stable item IDs and a car-specific listing keyed by car and item ID. Keep a single typed catalog for clients, server, previews and gifts. Store one integer coin balance and a source-tagged receipt history per account. Equipment is a separate selection. A gift of an effect can wait for the first earned color. Block voluntary purchase of a color-dependent effect until the player owns at least one paint color. Show how to earn one. Gifts can still be claimed and stored. A factory finish needs no color unlock.
- Online transactions use authenticated player identity, current server terms, inventory revision and a stable operation ID. Return an existing receipt for an identical retry, reject conflicting reuse. Commit inventory, coin change, ownership and receipts atomically in the player partition. Reject stale terms with a refreshed quote for confirmation. Enforce whole, positive, bounded rates and prices. Manual and checkout sales share one exact count calculation. Suggest the largest eligible stack first with stable paint ID order for ties. Allow editing quantities without changing the required total.
- Allow one discounted whole-coin price below the listing price. Availability and discount start are inclusive and end is exclusive, evaluated in UTC. Only currently published, available items enter checkout. Edits use revision checks and an audit record. No stacked discounts. New offers require a compatible renderer.
- Preserve existing offline play with the last confirmed equipment for that account. A reconnect reconciles any pending receipt before another debit. Shop writes require an online identity, including a guest identity. No offline minting. Keep owner-only Studio and gift permissions independent of guest access.
- Use a named public trial context distinct from owner skin trials. Reuse race setup and cleanup. Avoid starting a trial over a live race, active lobby or pending results. Preserve unsaved tuning and restore focus. For a non-paintable body, preview the compatible stock body without saving that switch.
- Reuse shared LiquidGlass.dev menu surfaces, touch controls, existing confirmations, race artwork, particle pools and audio. Keep the purchase cinematic separate from existing card flip behavior while sharing presentation primitives. Use a static highlight fallback on constrained devices. No feature flags.
- Ship preview access before wallet writes. Switch off legacy auto-effects only in the release that makes Metallic and Neon purchasable. Never charge for an item a supported client cannot use. Keep historical receipts and earned ownership readable across rollback.

## Economy reference

A perfect quest week offers 385 daily-pool and 135 featured-only cans. Direct SR expectation is 9.825. When all colors are unlocked and spare lower tiers are exchanged, long-run output is about 15.90 SR per week or 341 coins per 30 days. At this pace the four-car catalog takes about 50 weeks of endgame earnings. This excludes levels, gifts, spins, stockpiles and new offers. Actual balances vary. Measure the distribution of eligible stock and conversion behavior before retuning.

Sources include [paint rules](../../../src/domain/progression/carPaint.ts), [quest income](../../../src/domain/progression/quests.ts), [vehicle artwork](../../vehicle-artwork.md), [gifting](../../admin-gifting.md), [reward provenance](../../reward-provenance.md) and [multiplayer](../../lan-multiplayer.md).
