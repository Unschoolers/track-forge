# Content Studio MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Author, import, preview, validate and save/publish cosmetic content revisions in Race Control with unchanged car physics and existing ownership.

**Architecture:** Shared browser/API content codec; authenticated immutable catalog on existing Cosmos admin partition pattern; isolated shared-game-render previews and a mobile admin editor. Parallel branches/files are integrated behind typed contracts, not feature flags.

**Tech Stack:** TypeScript strict, Vite, Phaser 4, shared LiquidGlass DOM components, Azure Functions/Cosmos, Vitest.

**Spec:** `docs/content-studio.md`

## Global Constraints
- No feature flag, no integrated AI, no new vehicle physics/performance tuning. Explicitly preserve every existing default car light anchor and all existing skin IDs/ownership/reward release rules.
- Use shared presentation/renderer and RewardReveal; no duplicated reveal or direct grant route. Authoring/preview never writes player progression, records, ghosts or rewards.
- Enforce bounded typed input and exact revision publication; no public draft access; published catalog records alone never unlock equipment.
- 320px portrait, short landscape and desktop touch/accessibility; shared material primitives and no live-canvas refraction. Cyclomatic complexity <=20; mandatory standards gate.

## Review Focus
- Malformed/oversized raster or forged metadata: fail before save/publish; test actual header dimensions and bound payload.
- Collision or incompatible car ID: reject and preserve stock constants; test imported identity and fallback.
- Stale/duplicate revision, account switch, or failed network: do not publish a different revision or claim success; immutable hashes, ETag and UI confirmation tests.
- Non-owner or draft leaked: deny at existing owner route and never mutate progression; authorization tests.
- Day/night actual rendering and card rarity parity: reuse shared adapters, test exact fixture and reveal input; review real rendered preview.

---

## Phase 1 — Contracts and storage (parallel)
### Task 1: Shared catalog
Files: `src/domain/contentStudio/catalog.ts`, `tests/domain/contentStudioCatalog.test.ts`.
- [x] Add test for canonical `yellow:vintage` / `green:monster-truck`, unchanged IDs and base cars, rejection of physics keys, malformed PNG/WebP, dimension/header mismatch, invalid anchors/animation and record revision.
- [x] Implement `StudioContent`, `StudioRecord`, `decodeStudioContent`, `decodeStudioRecord`, `bundledStudioSkins`, supported kinds, rarities and validated local light anchor pairs. Accept bounded PNG/WebP uploads and bundled reference only for the exact existing skin definitions.
- [x] Run `npx vitest run tests/domain/contentStudioCatalog.test.ts` and integrate.

### Task 2: Owner catalog API
Files: `apps/api/src/admin/contentStudioRoutes.ts`, `contentStudioStore.ts`, `apps/api/src/index.ts`, focused API tests.
- [x] Test exact origin/owner auth, save validation, list/read revision, publish exact immutable revision with idempotency/ETag, no grant authority.
- [x] Implement owner GET `admin/content-studio` returning `{items}` summaries; POST `{action:'read',id,revision}`, `{action:'save',content}`, `{action:'publish',id,revision}` returning `{record}`. Size-limit and verify on server. Store isolated under existing admin partition pattern; no public read of drafts.
- [x] Run API typecheck and focused route/store tests; integrate.

## Phase 2 — Existing defaults and shared previews (parallel)
### Task 3: Cosmetic lighting
Files: `src/presentation/vehicleArtwork.ts`, `src/phaser/rendering/vehicleRenderer.ts`, `src/phaser/scenes/RaceScene.ts`, focused tests.
- [x] Pin all stock local lamp coordinates and transforms. Test skin-compatible overrides and fallback on no override or wrong base car.
- [x] Resolve per-skin visual light anchors for actual day brake and night light transforms without changing gameplay, and derive/verify existing skin defaults using their real art. Keep old call signatures compatible.
- [x] Verify rendering contract and seasonal skin tests; integrate.

### Task 4: Vehicle preview
Files: `src/ui/admin/contentStudio/vehiclePreview.ts` and narrowly shared renderer adapters, focused tests.
- [x] `createStudioVehiclePreview(content)` displays bundled actual artwork/bounds or validated uploaded image using shared vehicle art. Day/night, rotation and brake preview; actual shared Garage/presentation and race rendering where feasible, lifecycle cleanup; no fake mock or real race state.
- [x] Exercise bundled existing skins and dynamic image path; verify no progress writes and test preview controls. Visual browser review at mobile widths.

### Task 5: Other cosmetics preview
Files: `src/ui/admin/contentStudio/collectiblePreview.ts` and shared presentation adapters, tests.
- [x] `createStudioCollectiblePreview(content)` reuses actual card/avatar reveal/portrait+rarity, reaction/topper styling and sprite sheet frame choices. Preview override parameters additive and default production artwork unchanged.
- [x] Test shared artwork/reveal wiring, frame bounds, reduced-motion behavior and no grant paths; integrate.

## Phase 3 — Owner editor (parallel with preview)
### Task 6: Studio import/edit
Files: `src/ui/admin/contentStudio/studioPanel.ts`, styles, scoped component tests.
- [x] `createContentStudioPanel(request)` supports list, import existing skins, new item kind, label/base car/rarity, import PNG/WebP, Normal and Advanced controls, preview, save/read and explicit publish exact revision. No unresolved/generated IDs in existing reward grant routes.
- [x] Verify invalid file/metadata, safe error/retry, exact revision confirmation, mobile interactions. Integrate navigation and reset on logout in `src/ui/admin/main.ts`, `adminNavigation.ts`, `adminIcons.ts`.

## Phase 4 — Integration and release gates
- [x] Verify existing seasonal reward configuration and no regressions in ownership/gifting/cup reward contracts. Runtime activation of arbitrary new IDs is a separate security-sensitive verified vertical slice; catalog-only publication is explicit until that work is complete. No direct grant pathway or spoofed proof.
- [x] Run scoped tests, `npm run verify:standards -- origin/main`, `npm run build:admin`, affected API tests, preview visual QA. Review component behavior and original stock/skin regression evidence.
- [ ] Push branch and open review PR; do not merge before gates.
- [ ] Verify production sign-in/storage and actual Android device before release.

**Verification evidence:** Fast frontend suite passed (3,285 tests, four skipped); subsequent focused regression run passed (29 tests). Focused API reward/gifting/catalog suite passed (118 tests). Real Chromium 390×844 fixture rendered both bundled skins with the production garage painter and stationary Phaser day/night renderer and revealed a Legendary card from uploaded game artwork. The fixture used a mock empty owner catalog, not production data. All standards preflight checks passed, including TypeScript, Biome, both complexity gates, UI material and seasonal boundaries. Game, configured admin and API builds passed; the configured admin build places Phaser in a separate lazy-loaded chunk. No runtime entitlement/activation changes.
