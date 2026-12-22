# Wheeligans Shop Implementation Plan

> **For agentic workers** — Use superpowers:subagent-driven-development or superpowers:executing-plans for implementation. Check off each task only after verification.

**Goal** — Turn surplus Super Rare paint into permanent per-car cosmetics. Each phase ends with a usable player or operator outcome.

**Architecture** — Share one catalog, one server-authoritative transaction path and one resolved vehicle appearance. The game, trials, Shop Studio and Nearby consume the same decisions. Extend existing player records, gift adapters and menu components.

**Tech stack** — Strict TypeScript, Phaser, LiquidGlass.dev, Azure Functions, Cosmos DB, Vitest and existing Android, Windows and browser releases.

**Spec** — [Approved choices and proposed implementation defaults](../specs/2026-12-22-shop-economy-design.md). Reference snapshot [1e676a2](https://github.com/Unschoolers/track-forge/commit/1e676a2a9f69453678985757c4865fc50c1cc6cb). This branch contains planning documents only.

## Release map

| Phase | What someone can do when it ships | Parallel work | Release dependency |
| --- | --- | --- | --- |
| 1 · Try | Preview Metallic or Neon on a chosen car, drive the test circuit and return with the original build intact. | Appearance, trial isolation, Garage controls | None |
| 2 · Own | Exchange SR, buy and equip Metallic or Neon on any of four cars. Operators can price, publish, grant and reconcile all eight listings. | Account transactions, shop and cinematic, Studio and gifts | 1 |
| 3 · Complete | Personalize a car with Chrome, Pearlescent, colored tire marks and drift smoke. All 24 unlocks are available. | Body materials, wheel effects, controls and full-catalog checks | 2 |
| 4 · Promote | Schedule a featured sale, preview it, see the discounted storefront, then watch the offer expire without losing ownership. | Offer rules, Studio calendar, storefront and sales reporting | 2. Can ship before 3. |
| 5 · Show | See each racer's full look in Nearby and LAN, including through a rematch. Ghosts stay neutral. | Wire and lobby, remote rendering, cross-device checks | 3. Independent of 4. |

**Critical path** — 1 → 2 → 3 → 5. Phase 4 branches off 2. No standalone foundation release, no last-minute phase devoted only to testing. If the team pauses after any phase, all advertised features in that release work.

**Staffing** — One integrator and up to three Luna 6 workers. A, B and C identify workstreams within each release. Begin independent tests in parallel and join each dependency at its gate. Start 1A, 1B and 1C together against a shared typed fixture. When one finishes, move that worker to the matching phase 2 task. After 2, run 3A, 3B and 4A together. Then overlap 3C, 4B and 5A. Once 3 lands, finish 5B and 5C alongside 4C. 5A uses fixtures until 3B supplies the emission rules. Start work early on child branches and integrate only with the declared dependencies. Do not make storefront timing depend on a shader change.

**Ownership** — Use separate remote child branches off the reviewed integration head, for example `feat/shop-p2-wallet`. Push each tested slice there. The integrator owns cross-cutting registration, the shared catalog, `src/application/appState.ts`, `src/ui/uiHost.ts`, `src/phaser/scenes/RaceScene.ts`, `apps/api/src/index.ts` and any overlapping files. Workers expose small entry points with tests. Integrate into one review branch in dependency order and keep a releasable commit at each phase boundary. Do not merge partially functional paths. No production switches for work in progress.

## How parallel work joins

| Before coding | Shared decision the integrator records with a fixture | Who can proceed independently |
| --- | --- | --- |
| 1 | A Blue factory car, the same car with gold Neon earned through Red and a temporary Metallic override. Include the trial return context. | 1A produces the appearance. 1B and 1C consume the same sample and expose no grant path. |
| 2 | A revisioned 200-coin offer, player with 153 coins, staged debit of ten eligible cans, receipt with three coins left, and an expired quote. | 2A owns atomic writes. 2B owns the player flow. 2C owns terms, gift adapters and reporting. Validate all three against a real API response before shipping. |
| 3–5 | A single car with three distinct effect colors, a sale window, a fixed-art body and a second racer's incompatible appearance. | 3 owns rendering. 4 owns campaign behavior. 5 owns transport. Run the same cases again after integration. |

The integrator owns shared type declarations and fixtures, including a single price and eligibility resolver. Use the current phase's actual API and definitions at the release gate. Test doubles stay in tests. Treat each task's file names as proposed additions unless the file already exists. Extend or extract existing owners first.

## Global constraints

- Read [AGENTS.md](../../../AGENTS.md), [engineering](../../engineering-guidelines.md), [testing](../../testing-guidelines.md), [change workflow](../../change-workflow.md) and [menu system](../../menu-design-system.md). Before each task, refresh Graphify against the actual base. Trace imports, codecs, fixtures, existing assertions and clients on both sides of each boundary.
- No real-money flow, player transfers, bundles, boost trails or feature flags. Keep the 10:1 lower-tier conversion, 15 matching cans per SR unlock and all existing paint inventory. No performance or AI changes. Never wipe an existing wallet.
- Use shared surfaces and accessible touch controls. Verify 320px portrait and short landscape with safe areas. Respect reduced motion, audio preferences and low quality. Keep gameplay, menu glass and artwork separate.
- Keep strict types, explicit errors and existing module direction. Target cyclomatic ≤20, cognitive ≤15, no explicit `any`, no new cycles, no suppressed checks. Keep shared rules out of screen and renderer code.
- Treat each task below as a red → green → review cycle. Write the named test with the stated assertions first. Run that path and confirm the intended failure. Implement the boundary, run it again and require green. Commit and push the scoped files with the task ID and result. Run each phase gate on the assembled head.

## Review focus

1. A timed-out checkout retried after an APK update must recover exactly one receipt, even if the offer has since expired. See 2A and 2B.
2. A profile switch while loading an expensive preview must never show or debit the previous account. See 1B and 2B.
3. A mixed-color shortfall and a concurrent balance change must never consume a different set of cans than the player confirmed. See 2A.
4. A discount ending during confirmation and an unpublish after purchase must preserve the player's choice and prior ownership. See 4A and 4C.
5. When two identical cars cross a bridge, neither the other car nor a replay ghost should acquire the wrong material or trails. See 3B and 5B.

---

## 1 · Try the car before spending

**Demo** — From Garage on a fresh guest account, preview factory Metallic. With an earned paint, replace it with Neon. Drive, brake, drift and leave. Compare progress, selected equipment and unsaved tuning before and after. The original race context and account remain untouched.

### 1A · One appearance for every preview

- [ ] Create `tests/domain/shopAppearance.test.ts`. Assert four cars × two preview items, factory Metallic, no factory-only swatch, Gold on Red usable for Blue neon, and no gold body paint on Blue. Selecting Neon replaces a temporary Metallic selection. Verify a fixed-color body keeps its original art.
- [ ] Create `src/domain/progression/shopCatalog.ts` and `shopAppearance.ts` alongside it. Define `ShopKey = { car: CarId, item: ShopItemId }`, stable item IDs, `effectPalette(garage: PaintGarage): readonly PaintColor[]` and `resolveShopAppearance(input: AppearanceInput): VehicleAppearance`. Include car, body, paint, one finish, optional neon, streak and smoke colors. Resolve only the equipment for that car plus at most one eligible trial override. Keep the preview catalog limited to supported items.
- [ ] In `src/presentation/vehiclePaintArt.ts` and `src/phaser/rendering/vehicleMetallicReflections.ts` route explicit demo finishes through the existing body mask, including factory artwork. Test distinct cache keys for car, skin, paint and finish. Keep live rarity rules unchanged through phase 1. Rerun `tests/phaser/vehicleSpriteRenderer.test.ts`.

### 1B · A safe public test drive

- [ ] Create `tests/application/shopTrial.test.ts`. Assert zero progression, XP, records, ghosts, analytics playtime, challenge replies, Cup starts, retry consumption, saved preferences or unfinished-race recovery on finish, restart, exit and interruption. Reject unpublished items, active races, lobby, outstanding results and stale account epochs. Verify no owner-only skin access.
- [ ] Add `src/application/race/shopTrial.ts` with `startShopTrial(request: TrialRequest): TrialResult` and a distinct trial context. Add a bundled, versioned `src/application/race/shopTrialTrack.ts` fixture using existing track validation. Use a short loop with a straight, braking zone and connected turns. No inventory writes, AI opponents or external track downloads.
- [ ] Reuse race lifecycle in `raceGameCoordinator.ts`, `raceSetup.ts` and `raceSession.ts` in that folder. Apply one trial exclusion to result recording, driver activity, quests, pending recovery and race-time measurement. Keep the owner checks in `src/ui/garageSkinTrialActions.ts` intact. Abort stale loads, tear down temporary assets and restore the original overlay only for the same profile.

### 1C · A usable Garage preview

- [ ] Create `tests/ui/shopPreview.test.ts` with one-item selection, missing-color guidance, cancel, loading failure, account switch, focus return and a preserved Garage draft. Assert the preview cannot buy, grant or equip an unowned item.
- [ ] Create `src/ui/components/shopPreview.ts` with `createShopPreview(model: ShopPreviewModel, actions: ShopPreviewActions): HTMLElement`. Mount it from `src/ui/modals/garageModal.ts`. Preserve prior navigation and Garage choices. Use the same renderer as 1A and route Test drive to 1B. Show a reason if a trial would interrupt an active session.
- [ ] **Gate 1** — Run 1A–C together, including `tests/application/garageNearby.test.ts` and `tests/ui/raceFlyoverRenderer.test.ts`. Capture a touch preview and a complete test loop. Release only the demo. Rollback removes the public entry and leaves no stored trial state.

## 2 · Earn coins and keep a first purchase

**Demo** — Start with 150 coins and ten eligible cans split across two colors. Buy Metallic on Blue for 200, skip the cinematic and equip it. Relaunch. Blue still owns Metallic, Red does not, and both the wallet and Race Control reconcile. Repeat on a guest account. The first eight listings cover Metallic and Neon for all four cars.

### 2A · Authoritative exchange and checkout

- [ ] Create `tests/domain/shopEconomy.test.ts` and `apps/api/tests/progression/shopCheckout.test.ts`. Cover an unowned 30-can SR stack, unlocking for 15 and selling the remaining 15 for 75 coins. Check 150 + ten cans → 0 after purchase, 153 + ten → 3, 200 + zero → 0 and 149 + ten → unchanged. Reject negative, fractional and overflowing amounts, locked colors, duplicate ownership, forged prices, stale inventory and extra fields. Race two checkouts and replay after an uncertain response. Verify exact grant, debit and paint totals.
- [ ] Create `src/domain/progression/shopEconomy.ts` with `eligibleSales(ledger: QuestLedger): readonly CanLine[]` and `quotePurchase(input: QuoteInput): QuoteResult`. Use `paintOwner`, `paintRarity` and `getCarPaint` from `carPaint.ts`. Define `CanLine = {color: PaintColor, count: number}`. Aggregate duplicate color lines before validating availability or reject duplicates consistently. Initial rate 5 per SR. Required cans are `ceil(max(0, price − balance) / rate)`. Check safe integer bounds before arithmetic. Bind quantities by color, stable SKU, account revision, offer revision, effective price, rate and change. Reject a voluntary effect purchase with no earned swatch. Keep equipment and spending separate.
- [ ] Add `apps/api/src/progression/shopStore.ts` and `shopRoutes.ts`. Implement `commitShopOperation(command: ShopCommand): Promise<ShopReceipt>` on an authenticated player store. Include manual sale, purchase with optional explicit sale lines, and equipment changes. Check the immutable operation ID and payload before evaluating a retry against current terms. Recompute terms on the server at acceptance. Fresh conflicts return a new quote requiring confirmation. Verify authorization, ownership and account deletion fences every time.
- [ ] Extend `progress.ts` and `repository.ts` in that API folder. Add `shop` to player state and public projection, independent of `ledger.balance` which must remain the paint total. A missing shop decodes to empty. Malformed state must surface an error. Commit player update, shop receipt and any linked paint debit within the same ETag-protected player batch. Preserve the shop through unrelated updates, account linking, profile selection and retries.
- [ ] Extend `src/domain/progression/paintTransaction.ts`, `paintEconomyAudit.ts` and the history consumers with a typed SR sale debit. Preserve historical conversions including legacy rates. Debit inventory once and link it to the coin credit. Deploy compatible API and client history readers before writes. Exercise an older reader against the new debit in the compatibility tests. Use the existing supported-client minimum or a versioned history response if older readers reject it. Test a pre-shop profile with a custom neon preference, all paints and a second unrelated update. No auto-grant, reset or silent repair. Recheck `tests/domain/paintConversion.test.ts` and `apps/api/tests/progression/repository.test.ts`.

### 2B · Shared Shop, checkout and cinematic

- [ ] Create `tests/ui/shopCheckout.test.ts` and `tests/application/shopRecovery.test.ts`. Check both entry points, change of car, quantity and Max, mixed-color confirmation, conflicting quotes, double taps, backgrounding, offline retry, guest expiry messaging, account switch, muted sound, reduced motion, Skip, Equip now and Done. Dismissing the reveal cannot undo a purchase.
- [ ] Add `src/application/progression/shopClient.ts` through `cloudProgress.ts` and `cloudProgressWire.ts`. Expose `quote(request: QuoteRequest): Promise<QuoteResult>` and `submit(command: ShopCommand): Promise<ShopReceipt>`. Persist an account-scoped pending operation before submission, then reconcile it by ID on reconnect or app update. Never repeat a debit on a new account. Reuse the Garage mutation path in `src/application/race/garageFlow.ts`.
- [ ] Create `src/ui/modals/shopModal.ts`, opened from `src/ui/screens/homeScreen.ts` and `src/ui/modals/garageModal.ts`. Reuse 1C and extract the existing batch picker from `src/ui/components/paintCollection.ts` for manual sales. Show balance, car, price, owned items, precise sale lines and remaining coins. Expose no payment controls. Make the approved 100-coin Neon and 200-coin Metallic offers available together.
- [ ] Add `src/ui/components/shopPurchaseReveal.ts` and reuse vehicle artwork, audio settings and shared reveal lifecycle. Show a rotating car under moving lights, restrained particles and a distinct cue after confirmed ownership. Tap skips to a static result. Route Equip now through ownership validation. Deduplicate by receipt. Restore controls on success, error or dismissal.
- [ ] At this release boundary replace rarity-derived material, glow and glitter in `carPaint.ts`, `vehiclePaintArt.ts`, `garageModal.ts`, `src/ui/components/raceFlyoverRenderer.ts`, `src/phaser/rendering/paintRarityEffects.ts` and `vehicleSpriteRenderer.ts` with 1A. Remove the legacy preference as a grant source. Preserve skin-specific effects. Test factory Matte, earned body colors, bought Neon on common paint, SR with no automatic effect and gray ghosts. Keep the existing wire safe until phase 5.

### 2C · Live prices, gifts and a reconciled ledger

- [ ] Create `apps/api/tests/admin/shopConfig.test.ts`, `apps/api/tests/progression/shopGift.test.ts` and `tests/ui/shopStudio.test.ts`. Reject unauthorized edits, stale revisions and unavailable items. Exercise a live rate change from 5 to 6, a gift racing a purchase, duplicate delivery, revoke, expiry, and a successful claim followed by a failed history refresh. Verify a cosmetic gift grants no coins and a coin gift burns no paint.
- [ ] Introduce `src/domain/progression/shopOffers.ts` with `resolveOffer(config: ShopConfig, key: ShopKey, nowUtc: number): ResolvedOffer | null`. Begin with base price, rate, revision and published status. Implement owner-protected, revision-checked edits with history in `apps/api/src/admin/shopConfig.ts`. Register `src/ui/admin/shopStudio/workspace.ts` from `src/ui/admin/main.ts`. Reuse 1C for previews. Studio edits must refresh open storefronts and revalidate checkout without an APK.
- [ ] Extend `src/domain/progression/gifting.ts`, `giftCatalog.ts` and `rewardGrant.ts`. Add coin quantity and exact car/item grants via `apps/api/src/progression/giftDispatch.ts` and `giftTransactionStore.ts`. Use existing owner send, claim, revoke, history and recipient rules. Adapt `src/ui/admin/adminGiftPanel.ts`, `giftSelection.ts` and `src/ui/modals/inboxTypedGifts.ts`. Use the same ownership reducer and presentation as purchase. Require a released eligible listing on send, honor a valid issued gift after unpublishing and never duplicate a purchased item. No player transfer route.
- [ ] Extend `apps/api/src/progression/economyFeed.ts`, `economyDaily.ts`, `rewardProvenanceQuery.ts`, `apps/api/src/admin/analyticsReport.ts` and `src/ui/admin/analyticsCharts.ts`. Project typed shop receipts once by operation ID. Separate SR sale debits, coins earned, coins gifted and gross spend. Compute outstanding balances from account snapshots, accounting for deleted profiles. Keep prior paint distribution intact. Label incomplete coverage and exclude rehearsals.
- [ ] **Gate 2** — Reconcile every sample wallet against opening coins + conversion credits + claimed coin gifts − purchases. Verify player inventory and sale receipts also balance. Check that color ownership, eligibility for guest profiles and restored equipment are isolated across logins. Run `apps/api/tests/progression/economyDaily.test.ts`, `apps/api/tests/admin/analyticsReport.test.ts` and `tests/application/garagePaintConversion.test.ts`. Deploy compatible readers before writers, then release the client and make the eight listings available together. If interrupted, preserve pending receipts and ownership. Unpublish affected offers or restore valid terms. Never restore an older writer that drops wallet fields.

## 3 · Finish the 24-item collection

**Demo** — Fit Pearlescent, violet smoke, gold streaks and a third neon color on one car. Compare the Garage, test drive, flyover and race. Change the body color and return to Matte. Equipment on the other three cars stays unchanged.

### 3A · Chrome and Pearlescent

- [ ] Add `tests/phaser/shopFinishes.test.ts` for factory and repainted bodies, two identical models with different finishes, fixed art, day and night, bridge ordering, Low, Canvas and reduced motion. Confirm the alpha mask never affects trim, wheels or windows.
- [ ] Extend `src/presentation/metallicVehicleFinish.ts`, `vehiclePaintArt.ts`, `src/phaser/rendering/vehicleMetallicShader.ts` and `vehicleMetallicReflections.ts`. Implement `finishStyle(finish: PaintFinish): FinishStyle`. Chrome has stronger reflected bands. Pearlescent shifts the highlight hue as heading changes. Keep the base swatch recognizable. Stage masks on load, reuse shader instances and use distinct static highlights for fallbacks. No per-frame texture uploads.

### 3B · Tire streaks and drift smoke

- [ ] Add `tests/phaser/shopTireEffects.test.ts`. Pin independent colors for two vehicles, normal braking versus drift, default marks, off-road surface behavior, jumps, recovery, paused scenes and bridge birth layers. A replay emits neither effect. Compare identical race inputs with and without customization.
- [ ] Update `src/domain/race/effects.ts` and `raceEffectsTypes.ts` to preserve emitter identity for existing tire marks and tire smoke. The current records lack a vehicle identifier. Use `tireEffectState(vehicle: RaceVehicle): TireEffectState` to expose the existing eligibility rules for local and remote presentation. Preserve original physics, particle counts and random draws.
- [ ] Apply the tint at draw time in `src/phaser/rendering/raceEffectsRenderer.ts`, `nativeRaceParticles.ts` and `raceParticleStyle.ts`. Do not recolor weather, dirt sprays, Legendary trails or exhaust. Run `tests/phaser/nativeRaceParticles.test.ts` and `tests/phaser/raceEffectsRenderer.test.ts`. Respect the separate vehicle effect cap of 8/16/32 and race particle cap of 90 Low or 180 otherwise.

### 3C · Publish only complete items

- [ ] Add `tests/ui/shopCollection.test.ts`. Assert six paid choices × four cars, free Matte, 1,000 coins per car and 4,000 total. Confirm that the three effect colors can differ, a second preview replaces the first, owned equipment remains, and all 24 items support gifting, preview, trial, reveal, equip and removal.
- [ ] Extend the 1A catalog and the Garage selector in `src/ui/components/garagePaintPanel.ts`. Register Chrome at 200, Pearlescent at 300 and both new effects at 100 each. Reuse 2C offers, typed gift policies and receipts. Preserve any existing Studio overrides. Hide unsupported items from older clients and refuse incompatible purchases.
- [ ] **Gate 3** — Review matched before/after Android captures, p95 and p99 frame times, device heating, mask boundaries and palette clarity in motion. Verify ownership after restart across all four cars. Roll back individual offers by unpublishing them. Keep owned renderers and identifiers readable.

## 4 · Run a sale without releasing another APK

**Demo** — In Shop Studio, schedule Blue Metallic at 150 instead of 200. Verify the preview, live Home feature and Garage price. Let the offer expire during checkout. The player sees the new terms before spending. Someone who bought during the sale can still equip it after unpublishing.

### 4A · Timed terms

- [ ] Add `tests/domain/shopOffers.test.ts` and `apps/api/tests/admin/shopSchedule.test.ts`. Check before start, exactly at start, exactly at end, expired discount, unpublish, stale edit, invalid interval and discount greater than or equal to base. Confirm a retry of a committed sale uses the receipt price.
- [ ] Extend `shopOffers.ts` and the existing `shopConfig.ts` owner route. Keep the 2C resolver signature. Add featured placement, optional UTC listing window and one lower integer sale price with its own window. Return both prices, revision and next transition. Revalidate at checkout using server time even when the stored revision has not changed. Make client-side preview times ineligible for any mutation.

### 4B · Operator preview and publishing

- [ ] Add `tests/ui/shopSchedule.test.ts`. Prove preview time does not alter production, expired offers show correct status, and a conflicting save preserves unsaved edits. A non-owner cannot access drafts.
- [ ] Extend `src/ui/admin/shopStudio/workspace.ts` and add `schedule.ts` there. Show car, cosmetic, base and sale price, effective UTC window, published state and featured placement. Reuse 1C preview and 4A terms at the selected time. Confirm changes before publishing and show who changed what.

### 4C · Storefront and campaign reporting

- [ ] Add `tests/ui/shopStorefront.test.ts` and `apps/api/tests/admin/shopAnalytics.test.ts`. Exercise both entry points, sale ending while open, reconnect, no featured items, purchased then unpublished, duplicate events and clean separation of demos, gifts and sales.
- [ ] Extend `src/ui/modals/shopModal.ts` with featured offers and discounts above the car selector and categories. Preserve the Garage car. Refresh at the next transition and on resume. Keep price and availability outside rendering code. Requote a changed total before enabling confirmation.
- [ ] Extend 2C analytics with actual receipt prices, campaign revision, purchases by item and car, and time from first eligible sale to first purchase. Show the median and 90th percentile of currently sellable SR from the latest per-account ownership and inventory snapshots. Populate bounded, resumable snapshots, then reconcile changes by account revision. Show coverage and freshness. Do not scan player documents on each dashboard view.
- [ ] **Gate 4** — Demonstrate the full sale using a controlled clock, both eight- and 24-listing fixtures, old client quotes and an authorization failure. Revert a campaign by publishing corrected terms. Historical amounts remain immutable.

## 5 · Show the full look in Nearby

**Demo** — Two racers choose the same body with different finishes and effects. They brake side by side, cross a bridge, swap equipment while unready and rematch. Each device shows the correct appearance. Compare with a gray, effect-free challenge ghost.

### 5A · Transmit appearance and activity

- [ ] Add `tests/application/nearbyShopAppearance.test.ts`. Round-trip ready and lineup, invalid IDs and slots, host car restrictions, rematch, reconnect, mixed protocol versions, packet lengths, timestamps and malformed activity bits. Verify stale samples cannot revive smoke.
- [ ] In `src/application/multiplayer/controlProtocol.ts`, `nearbyGameCoordinator.ts`, `nearbyLobby.ts`, `nearbyRace.ts` and `nearbyRaceLineup.ts` send a bounded `NearbyAppearance` per slot derived from 1A for the actual race car. Keep owner identity and the existing host car-and-paint restriction. Never transmit balances, inventories or grant authority.
- [ ] We propose moving both transports from race protocol v9 to the next matching version. Current 23-byte poses lack braking and drift state. In `raceWire.ts` and `nearbyPoseSync.ts` append one validated activity byte for mark and smoke emission using 3B rules, 24 bytes total. Carry the bits with their source samples through interpolation, batch pacing and host relay. Reject unknown bits and incompatible race versions before ready. Keep the existing track-sharing protocol, race clock and progress packets. Verify transport and native packet-size assumptions.

### 5B · Render opponents with bounded effects

- [ ] Add `tests/phaser/nearbyShopEffects.test.ts`. Assert correct car, color and layer per slot. Check packet loss, recovery, departure, timeout, pause, rematch and two cars with the same skin. Keep personal, friend, creator and Cup replays neutral, without cosmetic emissions.
- [ ] Use `src/phaser/rendering/vehicleSpriteRenderer.ts` and a new `nearbyTireEffects.ts` adapter. Feed remote poses through 3A and 3B after interpolation. Distinguish live racers from recorded ghosts explicitly. Reset mark anchors at discontinuities, reduce remote density first and reuse the existing pools. Never append remote visuals to simulation state.

### 5C · Cross-device proof

- [ ] Extend `tests/application/garageNearby.test.ts`. Keep room membership, preserve Ready rules and re-read equipped choices on rematch. Verify that the cinematic cannot block the start sequence and a public trial never displaces a lobby.
- [ ] Update [LAN multiplayer](../../lan-multiplayer.md) and [vehicle artwork](../../vehicle-artwork.md). Run Android Nearby and Android–Windows LAN races plus a maximum-roster simulation. Compare timing, frame pacing, pose traffic and packet rejection with a matched baseline. Record physical-device coverage separately.
- [ ] **Gate 5** — Release matching clients together. A protocol rollback must keep peers on matching versions and preserve local ownership. Do not change replay storage or competitive scoring.

## Verification and handoff

Use the current [workflow](../../change-workflow.md) for every integration boundary. From the repo root, run `npx vitest run <frontend test paths>`. For API tests, change into `apps/api` and run `npx vitest run <test paths relative to apps/api>`. For example, run `npx vitest run tests/progression/shopCheckout.test.ts tests/progression/repository.test.ts` for task 2A. Require the new targeted test to fail for the intended reason before implementation and to pass afterward. Rerun adjacent suites whenever a shared decoder or rendering path changes.

Before pushing authored code, run `npm run verify:standards -- origin/main`, the affected unit and component suites, `npm run verify:complexity` and `npm run verify:complexity -- --api`. Run `npm run verify:ui -- origin/main` on UI changes. In a remote-only session use remote checks, list unrun checks explicitly and keep the review draft until verified. Prefer component tests and targeted device smoke checks over a large browser suite.

Each handoff records the demo result, changed contracts, exact test paths and commands, before/after mobile evidence for visual changes, any unverified device coverage, a rollback path and reviewer findings. Apply the existing API-first client compatibility sequence. Preserve committed balances, receipts and owned items through deployment, cancellation and recovery. Keep the offer catalog, price history and remote branch history auditable.
