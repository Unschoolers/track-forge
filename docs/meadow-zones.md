# Meadow scenery zones

Open **Tools → Zones** on a Meadow track. Pick a swatch, a brush size and a density. Drag a stroke to paint. Shuffle picks a new seed for subsequent strokes, so repainting changes the arrangement. The footprint follows your finger. The editor bakes the artwork on release, with one undo step per stroke. A second finger cancels the stroke for camera navigation.

| Swatch | What appears | Where to paint |
| --- | --- | --- |
| Forest | Sunlit trees, flowering canopies, shrubs, logs and wildflowers | Dry land |
| Dark | Taller, tightly grouped trees with cool shadows and less flowering undergrowth | Dry land |
| Rocks | Mossy boulders, scree and small stones | Dry land |
| Marsh | Reeds along the shore and floating lily pads | Across an existing water edge |
| Fans | Groups jumping and cheering in place, facing the nearest road or split arm | Beside roads |
| Erase | Reveals all painted cells and clears the ones under the brush | Any painted area |

Roads, water and hand-placed objects take priority. A stroke can be temporarily hidden by these constraints. The tint during a stroke and in Erase shows the stored footprint. Moving the road or editing terrain re-evaluates placement. Wetlands leave water depth, terrain and grip unchanged. Zone scenery has no collision or checkpoint behavior.

## Contracts

- The optional `Track.sceneryZones` field holds a single style per signed 32-unit grid cell. Each cell has integer `x`, `y`, `density` (1–100), `seed` (0–255) and a registered `kind`. There are at most 1,024 cells. The editor rejects an oversized stroke or expansion atomically. Empty layers are omitted. On import, invalid cells are ignored, the last duplicate wins, and an over-budget layer is dropped without discarding the course.
- `ZoneStroke` samples a swept circle, independent of pointer event frequency on a straight segment. The editor, storage and appearance decoder preserve the layer independently of texture paint and props. Cosmetic edits preserve the race revision and creator challenge. The core race decoder ignores zones. Frozen Cup course payloads and compact catalog previews retain their previous field sets.
- `prepareSceneryZones` is shared by the editor, race and flyover. It skips empty layers and environments without recipes. The placement plan uses the compiled path, terrain, manual obstacles, world coordinates and seed. Local spacing, road clearance, surface constraints and painter order are deterministic. A saved track contains no generated placements, cached artwork or animation state.
- Spectator groups hold five or six fans. Resolve the original anchors first, then grow groups by up to 28% where clearance allows. Adjacent groups share free space. A failed terrain or object check retains the original footprint. Changing the art must preserve other scenery positions and keep the tape clear of the road.
- `createZoneStamp` shares the [world lighting policy](normal-map-coverage.md) across views. Editor and flyover hold a static pose. Races on Medium and High animate only visible spectators. Each spectator variant uses a four-frame loop, with a new pose every 180 ms on the race clock. Both feet rise together and land at the same spot. Anchors, facing and ground shadows stay fixed. Staggered poses keep nearby groups from moving in sync. Pausing stops motion. Low quality and reduced motion use static artwork.
- Static cutouts are composited into cropped 256-unit chunks, starting at two texels per world unit. The resolution steps down only as needed to fit 22 MiB of base RGBA chunk pixels. Animated frames share one separate atlas. Padding isolates filtered edges. The editor reuses unchanged chunks. Test Drive drops the editor textures before race allocation and restores them on return. Race visibility follows the existing terrain window. There is no race-time placement, canvas drawing or zone texture upload after preparation. The memory budgets exclude driver overhead, source canvases and the separate 10 MiB cutout cache.

## Adding another environment

Reuse the stroke, storage, placement constraints, renderer and controls. Register the environment in the availability policy once it has its own recipe, obstacle footprints and artwork. Keep Meadow-specific props and colors in the presentation layer. Extend the typed recipe and label tables, explicitly classify each feature's lighting and motion, and exercise exported tracks, editor, race, flyover and unsupported environments. Leave saved layers intact on an environment switch.

## Verification

Use the [art atlas and scene comparison](gameplay-qa.md#fast-art-and-scene-checks) to check artwork, scale, lighting, animation and placement before running a full race.

Run `npm run verify:standards -- origin/main` and `npx vitest run sceneryZones editorZone zonePlacement zoneArt zonePresentation sceneryZoneRenderer normalMapCoverage raceFlyoverRenderer`. Build the API on both revisions and compare the packaged race verifiers byte for byte. For visual QA, test a wet shoreline, a split road and overlapping forests in daylight and at night, then reopen a saved track. Compare matched unpainted and painted races with the same viewport, quality, weather, inputs and roster. Record start-to-countdown separately from CPU frame time, render submissions, texture uploads and actual frame intervals. Software WebGL measurements cannot establish mobile refresh rate.

### Cityscape districts and zone editing

Cityscape uses the same deterministic painted cells and renderer, with Old
Town, Downtown, Industrial/Harbor, Urban Park and Race Festival recipes.
Only the active environment's paint and zone layer is visible. Switching
between environments warns when hiding existing artwork; it never converts
or deletes the other environment's artwork. The optional
`cityscapeAppearance` field is independent of the legacy Meadow layers.
Both zone layers retain the same 1,024-cell budget.

Select a connected region with the Zone tool's **Select** mode; its density
slider changes that region without repainting or reshuffling it. The editor
shows stored cell tints, the selected footprint, used capacity and rejected
brush previews. Props can be placed over zones: placement suppresses only
conflicting generated objects near the prop, while compatible low vegetation
can remain under a canopy. Removing the prop restores the deterministic
scenery. These appearance changes do not alter track physics, replays or
race signatures.
