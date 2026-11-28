# Terrain level 2 implementation plan

**Goal:** Let creators paint ground, level 1, and level 2 terrain in every environment, and race on the resulting geometry.

**Contract:** Ground remains implicit, existing hill cells remain level 1, and a hill cell with `level: 2` represents the higher plateau. Each level is 24 world units. Terrain and relative bridge structures remain separate; a level-2-spanning bridge across a valley is a later feature and must not be implied by this change.

**Approach:** Retain the sparse grid and compile a continuous height field from the level-1 and level-2 masks. This keeps the legacy ground-to-hill slope and geometry path while allowing adjacent levels and direct ground-to-level-2 transitions. Explicit absolute height tools are preferable to repeated raise/lower strokes because their effect is predictable during a drag and can be undone as one gesture. Keep one canonical terrain surface for physics, roads, and presentation.

**Compatibility:** Preserve old cells and old track and score identities exactly. Include level 2 in geometry and score identities. Reject invalid levels on shared input; use new unsigned and signed export versions for level-2 tracks so older releases reject them rather than silently flattening them. Preserve level on expansion, save, load, import, export, and multiplayer transfer.

**Slices and checks:**

- [x] Domain: paint and normalize both levels; compile continuous heights, gradients, and road-aware slopes; cover legacy and mixed-level inputs with unit tests.
- [x] Editor: clearly select level 1, level 2, ground, or water; preserve preview, touch, and undo behavior.
- [x] Presentation: distinguish higher surfaces and their slopes in the shared editor/race renderers and fallback across all four environments, using existing bounded caches.
- [x] Interchange: validate and round-trip old and new signed/unsigned tracks and nearby transfers; reject malformed level data.
- [x] Integration: exercise geometry cache invalidation, record identity, track expansion, vehicle support, and relative overpasses. Check the supplied legacy tracks.
- [ ] Run focused checks, `npm run verify`, and mobile QA if supported; review the combined diff. Document any device or release limitation.

**Alternatives:** A separate independent terrain layer or an unrestricted 3-D structure system would complicate persistence and editing before there is a concrete need. A second kind of hill without an explicit numeric level would couple appearance to height. Neither is required for this slice.
