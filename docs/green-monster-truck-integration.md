# Green Monster Truck — integration preparation

Status: registered for verified Cup settlement; no Cup has been configured or reward issued by this change. Persistent ownership is additive and the Garage hides the skin until owned. ID `green:monster-truck`, display name "Monster Truck 1980" (subject to product approval). Legendary cosmetic for Green only; no physics, collision, AI tuning, scores, paint ownership or existing reward changes. No feature flag. Keep unreleased reward details out of the player-facing UI until settlement.

## Phase 1 — asset contract
- `src/assets/vehicles/green-monster-truck.webp`: 768 × 611, transparent, +X forward, centered, 130378 bytes, SHA-256 `9089cf313478c3f35973413d01396b304ab77382cbbf10a18b9f37cf0f863eac`.
- `src/assets/normal-maps/vehicles/green-monster-truck.png`: 384 × 306 RGB, 13131 bytes, SHA-256 `44f8b0909133c28a0cc2e674172ba7f00f9fc58fc6123ad2efd654efb8479443`. Independent geometric body/tire crown; +X right, +Y up, +Z toward camera. Candidate, not a detailed tread bake.
- Binary assets committed from the uploaded ZIP; CRC validated. Source alpha isolates the vehicle. Broad green paint shading reduced but true light-free albedo cannot be guaranteed from a rendered source. Review with existing day/night and low-quality pipelines.
- Preserve centerX 0 and the current 1.4× visual scale (50.4 world units); review wheel overhang, bridge occlusion, lamp/boost/shadow placement at race zoom. Keep the existing 0.88 visual scale; never change collision.

## Phase 2 — domain and persistence
- Extend vehicleSkinId and vehicleSkins with exhaustive registry and rarity metadata; replace singleton Vintage ownership/equip assumptions with per-car state, preserving legacy Vintage data and compatibility. Validate skin/car match and ownership server-side. Keep old wire records readable; deploy API first.
- Generalize progression/repository, cloudProgressWire, questService, cosmetic equip/restore, reward history and admin player garage. Do not bind to a cup or award automatically until the reward rule is explicitly selected.
- Use the existing seasonalFeatureRegistry/Feature Lab for authorized preview, and keep player visibility tied to ownership/release policy.

## Phase 3 — presentation
- Make vehicleBitmapArt, vehicleArtwork and picker/flyover use the registered skin rather than a Vintage boolean. Generalize raceSun normal-map key and vehicleSpriteRenderer seasonal lookup; keep shared pooled textures. Extend offline normal generator to reproduce the monster profile independently of livery.
- Use existing Legendary effects by rarity, not a Vintage ID condition; no new render pass. Reuse garage, picker, setup, nearby, ghost and admin presentation paths. Keep existing paint/skin precedence. Review local visual lamp anchors and shadow footprint without modifying simulation.
- Extend nearby control validation, replay metadata and shared server codecs to validate each registered skin and car. Preserve old ghosts and mixed-client fallback policy; no silent errors.

## Phase 4 — verification and release
- Focused component/domain/API tests: stock and Vintage regressions, per-car equip/restore, invalid skin/car or unowned skin rejection, legacy data decode, feature visibility, multiplayer and ghosts, bitmap sizes and normal-map keys, texture reuse, Legendary effects and low-quality/reduced-motion paths.
- Run standard verify/CI, enforce cyclomatic complexity <=20, and compare actual Android day/night and bridge rendering plus frame interval p95/p99. Use existing AI tuning benchmark if any gameplay timing changes are observed; no AI/physics changes intended.
- Release only after explicit reward rule and date selection. Rollback must retain already-owned cosmetics and avoid corrupting Vintage state.

## Admin APK acceptance
Sign in as the configured Feature Lab owner, select a regular track, open Race Setup → Admin Feature Lab → Test Monster Truck 1980. The existing preview command selects Green and excludes progression, scores, saved ghosts and ranked play. Validate that normal users do not receive the preview action, that the skin stays hidden until owned, and that Cup reward validation accepts the registered ID only for Green. Deploy compatible API and mandatory client before configuring the first reward. The existing immutable Cup revision remains unchanged. The normal-map candidate is loaded independently by the race sun; a physical Android visual pass is still required.
