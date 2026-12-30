# Environment authoring

Start with a generated review course. It uses the production import, brushes,
track geometry and placement code. No private track, login or player save is
required. Run from the repository root with Node 26 and installed dependencies.

## Review a draft in the editor

Choose **View → Review** or **Editor menu → Review track** on an editable track.
The review uses unsaved edits and the active environment. It never repaints a
zone, changes the road or saves the draft. Close the review to stop its work.

- Cycle through painted zone types. Counts combine patches of the same type.
  Each entry shows the main landmark count and the total generated scenery.
  When the landmark count is zero, the review explains a representative
  rejected site. For example, farms require at least 40% density and enough
  dry pasture for the paddock.
- Use **Close-up** to inspect that site or an accepted landmark. **Show on
  track** centers the live editor on it. The map uses production placement
  and daytime scenery stamps with simplified roads, water and manual markers.
  Use **Drive** to see full materials, lighting and weather.
- **Next steps** lists up to three road checks. Jump to a marked problem with
  **Show**, or choose a suggested tool to continue working.

For repeatable screenshots run `npm run qa:menus -- --screens editor-review,editor-review-ready,editor-review-detail`.

## Compare terrain depth at race zoom

Run `npm run dev` and open `/qa/visual/depth/` on the local server. Choose a
signed track export with hills. Scrub to a straight between two hills, then
press **Play** or pause and switch between A and B. Each keeps its own pair
of rates. Switching preserves distance, zoom and animation time. **Replay**
starts from the last position you chose on the slider. Use **Night**
and **Close-up** to inspect the top seam and the moving edge details.

The numbers are screen pixels per 100 pixels of road travel at fixed zoom and
heading. A starts at 100 / 108 / 118 and B at 100 / 106 / 112. The road and
cliff foot stay at 100. Across a wide plateau the mesh, rim and prop roots
share one rate. A four-cell average eases the projection near a shoulder or
an elevation change, so a thin ridge between two roads can move less.

The counts beside the name show the source hill cells. **L1 only** previews a
copy with Level 2 lowered to Level 1. Changing material previews the same
route across environments. All changes stay in memory. The lab uses the race
terrain renderer, a scripted camera and a single car. Use a real Medium race
on the target phone to measure frame pacing with the HUD, opponents and zones.

## Fast checks

| Goal | Command |
| --- | --- |
| Validate the catalogs, build a course and inspect counts without a browser | `node qa/visual/district-review.mjs --environment grass --recipe-only` |
| Check paint masks, finishes, normal maps and directional lighting | `node qa/visual/paint-review.mjs` |
| Inspect ground, roads, manual props, brush samples and zone art at game scale | `node qa/visual/atlas.mjs --environment cityscape` |
| See day and night in the editor and on the grid with a race sample | `node qa/visual/district-review.mjs --environment cityscape --measure` |
| Check a portrait layout and compare the unpainted course | `node qa/visual/district-review.mjs --environment grass --viewport 390x844 --compare-source` |

Run the full synthetic coverage matrix before changing an environment contract:

```sh
node qa/visual/district-review.mjs --environment all --recipe-only
node qa/visual/district-review.mjs --environment all --weather all
node qa/visual/district-review.mjs --environment kids-room --weather all --viewport 390x844
```

For fast, full-course top-down artwork inspection without starting a race:

```sh
node qa/visual/course-renderer.mjs --environment all --lighting both --weather all
```

This creates up to 24 PNGs, an offline `index.html` contact sheet and a
`manifest.json` with coverage, timings, hashes and explicit preview limits.
It uses production Canvas artwork, terrain and road tile layers, zone placement,
manual scenery and weather surfaces. It is a static composition, not a WebGL
frame: live precipitation, dynamic lighting and actors, some live road cues,
and device frame-rate behavior still require the full race capture/benchmark.
A missing or duplicate image makes the command fail.

The all-environment run reuses one local server and one browser (when capturing).
It produces a root `review.json` and per-environment reports and galleries.
Each generated course must demonstrate all registered texture and zone kinds,
manual props, allowed decoration styles, both hill contours, water and
compiled street/dirt/ice blends. Its manifest also lists each zone's declared
terrain and decorations, plus the independent-prop artwork audit. A recipe-only
run verifies coverage without starting Chromium. Browser captures pair day and
night and, for races, clear, thunderstorm and snowstorm. Weather is not applied
to the editor. Each report records the matched settings and image hashes.
A failed environment is reported separately and makes the matrix exit nonzero.
The browser uses the real race startup flow; a failed capture is not a pass.

Use `grass` for Meadow, `cityscape` for Cityscape, `desert` for Desert or
`kids-room` for [Kids’ Room](kids-room-environment.md). All four environments
generate a source course with their registered props and a painted course
using their own brush layers.

The browser commands use Playwright Chromium. Set `CHROMIUM_PATH` for an
existing executable. Each run uses a fresh ignored directory under
`qa/results/`. Use `--out` to choose a new directory. Review `index.html` for
matched screenshots, `atlas.png` and `atlas.json` for artwork, and `review.json`
for coverage, course hashes and individual capture reports. The recipe-only
path omits the atlas, gallery and captures.

To adjust a swatch, edit the generated `recipe.json` and replay it on the
same source. The unedited recipe reproduces the identical painted export.

```sh
node qa/visual/district-review.mjs --environment cityscape --recipe-only --out qa/results/base
node qa/visual/district-review.mjs --track qa/results/base/source.trackforge --recipe qa/results/base/recipe.json --compare-source --out qa/results/replay
```

## Environment paint masks

Run `node qa/visual/paint-review.mjs` to check the entire catalog. To see which
finishes occur on one or more courses, supply exported tracks as local inputs.

```sh
node qa/visual/paint-review.mjs --track first.trackforge --track second.trackforge
```

Open `index.html` offline. Each row shows the original, baked artwork, white
paint mask and all finishes before night lighting. Orange outlines count actual
placements from the active zones on the imported tracks. The full audit runs
even when a course uses no paintable features. Fixed artwork has its own gallery.
Check visually that windows, lettering, reflections and weathering are in the
right places. A color key alone cannot tell whether glass was painted by mistake.

`paint.json` contains per-cell coverage, mask overlap, diagnostics and usage
counts. JSON and errors use zero-based indices, while gallery numbers start at
one. The optional summaries include track names. Keep private reports local.
The tool never writes back to a track or exports the course, challenge or ghost.

### Paint and lighting in one review

Open **Directional lighting** to compare the source, tangent-space normal and
two opposite lights. Each preview uses the unpainted diffuse, before the
lighting bake. The diagnostic lights emphasize small slopes and preserve
transparency. They do not simulate the race renderer. Use **Paint finishes**
to compare masks and colors. **Fixed artwork** names any normal-map exceptions.

Every entry in `qa/visual/paintCatalog.ts` requires both a color policy and a
normal policy. Fixed colors still need lighting. Declare the number of rows and
columns for an atlas, and use one of these normal policies.

| Policy | Authoring rule |
| --- | --- |
| `height` | Pair the diffuse with the matching PNG under `src/assets/normal-maps/environments`. Declare full or half scale. Red slopes follow decreasing image brightness to the right. Green slopes follow increasing brightness down the image, since tangent Y points up. |
| `wave` | Use for water generated from the periodic wave field. The check uses the two dominant wave components independently of color. Use `cells` in row order for mixed atlases. |
| `none` | Give a reason. Only unbaked fixed artwork such as a daylight exposure mask or retired art may opt out. |

The command checks the disk inventory and verifies the source, normal and
baked hashes in `src/assets/baked/sources.json`. The browser decodes the pixels
and checks **each cell**. A strong neighbor cannot hide a broken sprite.
`paint.json` reports each cell's kind, visible samples, slope spread and X/Y
alignment. Errors identify the sheet, zero-based cell and affected channel.

- Check every normal pixel for opacity, forward-facing Z and unit length
  within 0.008, the generator's RGB quantization tolerance.
- Check slopes on the visible interior (alpha at least 128), excluding a
  one-pixel perimeter so derivatives never sample an adjacent cell. Combined
  X/Y standard deviation below one 8-bit channel step indicates a flat field.
- Require a normalized dot product of at least 0.2 per axis with a nonzero
  reference gradient. This catches reversed red or green channels and many
  shifted maps. It cannot prove that every local slope is correct.

Use the [lighting generator and exact verifier](normal-map-lighting.md) when
changing a source or normal. The [coverage tests](normal-map-coverage.md)
also check runtime bindings. No audit code runs in the game.

### Adding artwork

1. Declare each diffuse sheet under `src/assets/environments` in
   `qa/visual/paintCatalog.ts`. Include its actual baked URL when available.
   Reuse the renderer's cell layout and palette. The inventory test compares
   both directories with the declarations so an omitted or duplicate path fails.
   Include the normal policy and grid used by the lighting generator.
2. Choose `fixed` for authored colors, including Meadow flowers and manual
   scenery. Every inspected sheet or cell must contain visible art. Strong
   visible magenta is reserved. Fixed art fails for a keyed pixel where
   `(min(red, blue) - green) × alpha / 255` reaches 112. This allows soft pink
   highlights and compression noise without tinting them.
3. Choose `magenta` for a recolorable sheet. Declare its stable feature ID,
   finish count, label resolver and production paint function. Use
   `paintKeyedPixels` from `src/presentation/environments/keyedPaint.ts` when
   mixing a pigment. Author the shaded mask with the shared `isMagentaPaint`
   rule. Red and blue carry the pigment, green carries the neutral base.
   Keep glazing, decals, permanent metal and contact shadows outside the key.
4. Reserve at least 2% of the visible area of **each** paintable cell for the
   mask in both versions. Their intersection divided by their union must reach
   75%, weighted by alpha. These bounds allow small details and some drift from
   lighting and compression. They reject missing or displaced masks.
5. Preserve alpha through baking and painting. Every finish must remove the
   visible key, keep the base shading and leave all other RGBA bytes unchanged.
   The audit checks shading with a light and dark swatch of equal pigment.
   Distinct finish labels must give distinct pixels. Reuse a label only for
   intentional repeats, such as the two alternating finishes on aged roofs.

The mobile Chromium suite runs `qa/browser/environment-paint.spec.mjs` against
the real files with no private inputs or gallery rendering. Run it locally with
`npx playwright test --config=playwright.mobile.config.mjs qa/browser/environment-paint.spec.mjs`.
The CLI and the browser test use the same audit. A failed audit exits nonzero.

## Where changes belong

| Responsibility | Source |
| --- | --- |
| Environment ID, placeable kinds, allowed zone kinds and stable brush IDs | `src/domain/track/{trackEnvironmentId,trackEnvironment,sceneryZones,texturePaint}.ts` |
| Active and hidden layers, including legacy root fields | `src/domain/track/environmentAppearance.ts` |
| Base palette, scenery and ground art | `src/presentation/environments/index.ts` and the environment it selects |
| Diffuse and normal pairs, one per material ID | `src/presentation/environments/{meadow,cityscape,desert,kidsRoom}/paint.ts` |
| Brush labels, guidance, thumbnail and ordered rules for each zone | `src/presentation/environments/{meadow,cityscape,desert,kidsRoom}/zones.ts` |
| Shared rule types, footprint, rotation, surface policy and plan bounds | `src/presentation/environments/zones/{types,layouts,index}.ts` |
| Writable layer of a disposable review copy | `qa/visual/environmentContract.ts` |
| Example strokes and required features, atlas specimens | `qa/visual/zoneExamples.ts` and `qa/visual/atlasCatalog.ts` |

1. Keep wire IDs stable. Meadow owns the root appearance fields. Cityscape
   owns `cityscapeAppearance`, Desert owns `desertAppearance` and Kids’ Room
   owns `kidsRoomAppearance`. Switching themes must preserve inactive layers
   and undo. Review any new saved field separately before enabling it.
2. Pair every enabled material with its own diffuse and normal source. Use the
   shared loader in `grassPaintMaterials.ts`. Mark unsupported palettes and
   zone catalogs explicitly. Never borrow another theme's material by number.
3. Define each brush in the owning theme. The `spectators` entries share
   crowd placement in Meadow, Cityscape and Desert. Cityscape adds festival
   stalls, Desert adds service tents and Kids’ Room places toy spectators.
   Keep rule order stable because the index participates in the seed. A habitat selector
   returns an ordered subset of its declared rules. Include every possible
   rule so the planner can size its window once, including neighboring cells.
4. Reuse placement, baking, culling, lighting and motion. Classify any new
   feature in the shared layout and artwork policies. Keep generated items
   out of saves. Check the editor, flyover and race before shipping.
5. Add a reproducible stroke where its feature can survive the road, water
   and manual obstacle checks. The example must place its own thumbnail
   feature. Add secondary expectations for features such as reeds, a marina
   or a festival stall. Add world-scale atlas specimens for the new art.

## Regression checks

```sh
node --test qa/visual/paint-review.test.mjs qa/visual/atlas.test.mjs qa/visual/district-review.test.mjs qa/visual/environment-course.test.mjs
npx vitest run zoneTrackPresentationContract zonePropArtworkAudit editorDecorationControls environmentAuthoring paintCatalog paintCheck paintReference normalCheck normalLight districtPaint paintMaterialIsolation zonePlacement zonePresentation editorZoneControls normalMapCoverage raceFlyoverRenderer
```

The course covers street, dirt, ice, two hill levels, water and each manual
prop kind. It checks the imported material lanes across a signed tile seam,
counts zone features and compares two overlapping placement windows to a full
plan. The atlas checks opaque tiles, cutout borders, distinct prop variants,
day/night differences and crowd loops. Inspect road alignment, transitions,
prop orientation and relative scale visually. A pixel hash cannot judge those.

Use the [scene comparison procedure](gameplay-qa.md#fast-art-and-scene-checks)
for matched performance comparisons. The WebGL sample separates uploads and
draws from CPU timing. Verify frame rate on device. See the [brush contract](grass-texture-brush.md)
and [zone contract](meadow-zones.md) for save limits and caching budgets.

## Zone presentation contract

A zone is a place, not a ground texture or a prop collection. Every zone in
the domain's per-environment kind list must have an exhaustive presentation
definition in the owning environment's `zones.ts`, including:

- Its label, thumbnail, placement rules, footprint and day/night artwork.
- A nonempty `trackDecorations` list of existing road-decoration IDs. The
  editor combines the environment's explicit base palette with the choices
  declared by zones painted on the active course. It never borrows a City
  palette for another environment. Erase remains available; existing saved
  road marks keep rendering even when absent from the current palette.
- A `terrain` definition naming the level-1 and level-2 plateau/slope
  swatches and water sheet/cell. Use `terrainMaterialReferences.ts` for the
  existing, production-bound theme materials. Sharing a theme's terrain art
  is explicit in each zone, not an implicit fallback. At present the terrain
  renderer bakes one shared material profile per environment; distinct
  per-zone terrain overrides need a tile-baked, transition-aware renderer
  extension and matching visual QA before they can be enabled. Terrain
  geometry, water hazards and heights are not presentation data.

New road-decoration IDs also require a separate saved-track compatibility
review. This contract changes neither the track codec nor the physics inputs.

### Layered cutouts

Build depth inside a stamp. Paint the ground or contact patch first. Use
`raisedCutout(ctx, height, night, paint)` for a solid roof plane, a leaf cluster
or another isolated silhouette, then add highlights. Canvas casts a shadow for
each paint operation, so keep seams and trim outside the callback. Height is in
local drawing units. The helper accounts for canvas scale and shortens the
projection at night. Small details turn with the finished stamp. Keep long
ground shadows in the world-aligned pass.

- Common broadleaves use four dedicated crowns from `broadleaf.webp` above
  the shaded branches. Keep the manual prop sprites independent. City trees
  scale with their grates and planting beds. Woodland pines, birches and Dark
  Forest use the woodland sheet with their own light and understory.
- Animated WebGL races separate the canopy from the bed. Keep the ground
  shadow in the tile. Check that the crown still overlaps its boughs on
  opposite sides of the camera. Trees use the same projection and visibility
  window as buildings. The editor and still modes bake the complete tree.
- Animated Meadow WebGL races keep ground contact, paths, hooves and shadows
  in the scenery tiles. Pair each entry in `meadow/meadowBase.ts` with its
  raised artwork in `meadow/meadowPanels.ts`. Keep the still painter complete
  for the editor, Canvas, Low quality and reduced motion.
  - Each drawing uses local coordinates with 100 units per placement. Measure
    the visible bounds across every pose, finish and light. Allow room for
    shadow blur and glow. Rotate the trimmed canopy around its planting point.
  - Share a single sheet per lighting pass. Key it by appearance, excluding
    camera position, placement phase and orchard orientation. The full
    catalogue must fit within 2048 × 2048 including transparent gutters.
    Upload it before racing and reuse vertex and index buffers during play.
  - Use elapsed time and the placement phase for wind, ripples, wings, sails,
    chimney smoke, grazing and cheering. Keep the animated panels aligned with
    their bases as the camera crosses the subject. Check all eight zones at
    race zoom and close up by day and night. Exercise atlas packing, culling
    and time jumps in `tests/phaser/meadowGeometry.test.ts` and
    `tests/phaser/sceneryZoneRenderer.test.ts`.
- Work in the original 192 px district cell. Match the upper hips and wings in
  `cityscape/houseRoofs.ts` to the keyed pigment and occupancy of the house.
  Old Town and Meadow cottages share the painter. Keep the tower pool,
  helipad, bridge and radio mast open when editing `cityscape/towerRoofs.ts`.
- For Downtown, trace the outline of each roof clockwise in its original
  192 px cell in `cityscape/towerProfiles.ts`. Leave two separate footprints
  under the skybridge. Align fan centres with the vents on the roof.
  - In animated WebGL races, bake the plaza, contact shadow and entrance
    lights into the street. Keep the original roof pigment and trim on the
    raised layers. The editor, Low quality, reduced motion and Canvas use
    the complete still stamp.
  - `cityscape/towerAtlas.ts` packs the used finishes, one crown per design
    and the shared glass, rotor and beacon into a single texture. Keep the
    two-pixel gutters. The eight designs and six finishes fit in at most
    8 × 8 cells of 136 px each (4.52 MiB of RGBA pixels).
  - Set the roof and crown bounds in the 132 px inner panel. Use exclusive
    right and bottom coordinates. Check all six finishes in both lighting
    modes, including the glow. Leave two clear texels around the painted
    area. Crop the quad and its texture coordinates together, keeping the
    original scale and optical centre. Keep walls, fans and the beacon
    within the original 192 px district cell used for visibility checks.
  - `TowerGeometry` projects each crown away from the camera centre by up
    to a quarter of the lot size, scaled by the existing building height.
    The roof and fans follow 91% of that shift. Connect the visible walls
    to their fixed ground corners. Check both directions through the centre,
    the mast at night and the road edge at race zoom. Cull from the fixed
    footprint only while the projection moves strictly outwards.
- For the other Cityscape zones, use `cityscape/cityRelief.ts` to register the
  moving part against its fixed base. In animated WebGL races, Old Town lifts
  roof details, Urban Park lifts the bench tops, Race Festival
  lifts the canopy and its string lights, and Docks lifts cargo, roof fittings
  and pier lamps. Keep pads, shadows, pier decking and pools of light fixed.
  Use the complete stamp for still modes and the editor.
  - Paint each appearance used by the route once into the shared Cityscape
    sheet. Each 128 px slot reserves two clear pixels on every side. Include
    the finish in the key only when it changes the upper artwork. The current
    catalog fits within 12 × 12 slots (9 MiB RGBA at maximum).
  - For a new design, check the alpha bounds of each finish in daylight and
    darkness. Set the symmetric inset in `cityLayers.ts` so two clear texels
    remain inside the cropped frame. Keep the original 124 px frame size in
    `setTrim` so the artwork stays registered with the base.
  - Check rotation and registration on both sides of the street, day and
    night. Pan off screen and back, then hold the camera still. Reuse the
    texture and resume at the current projection without changing placement.
    Festival crowds and the crane transfer keep their own animation timing.
- In the freight yard, keep the cantilever over the road open. The working
  area stays behind the portal. The editor, Low quality and reduced motion
  use the complete still crane. In animated races, bake only the fixed
  supports, loading beds and ground shadows into the yard. Both versions
  share the same placement and heading.
  - Keep the two stacks aligned with `YARD` in `craneMotion.ts`. Check the
    grip, lift, traverse and release in both directions. The same striped
    container must stay on its stack until the spreader locks again.
  - Paint moving parts once in the shared 256 × 256 sheet in `craneArt.ts`.
    Each visible crane uses seven sprites. The boom and rail shift with the
    camera by at most 3.5% of the lot width. The seated load and feet stay
    fixed. Check the moving load shadow against the world lighting.
  - Sample race time plus the existing placement phase. Driving back into
    view must resume the transfer without restarting it or repainting tiles.
- Work in the original 256 px Desert cell. The Strip uses
  `desert/resortRoofs.ts` for upper floors, inlay and domes. Paint the neon
  and signs last. Other Desert lots use `desert/lotRelief.ts` to raise
  individual regions of the base art. Keep the original complete stamp for
  the editor, Canvas, reduced motion and Low quality.
  - For animated WebGL races, trace clockwise wall runs in the same cell
    coordinates. Keep courtyards open. Mark rooftop equipment as inset.
    `desert-walls.webp` contains five horizontal bands for resorts, Route 66,
    Ghost Town, hangars and rally tents. Use the lit and shaded versions
    from the shared sheet. Roadside lamps stay fixed. Roof signs, radar and
    saucer lights move with their mountings.
  - `reliefAtlas.ts` packs just the used tops and wall finishes before the
    countdown. Keep the complete Desert palette within 2048 × 2048. The
    Desert atlas check measures transparent borders in both exposures.
    Mesh vertices change in place while driving. Avoid new texture uploads.
  - Keep the sandstone bench and scree below the moving mesa cap. Separate
    the highest palm fronds from the smaller palms. Sway uses a 250 ms
    clock with a placement phase. Camera projection follows every frame.
- Keep [Kids’ Room](kids-room-environment.md#race-motion) bases in the
  existing stamp bounds. Register moving parts in `kidsRoom/roomAtlas.ts`.
  Keep broad scenes aligned with `floorPlan.ts` and use the swept bounds of
  the train or crane when indexing and culling across chunks.

Retain the stamp size, cache key and placement footprint. Check the day and
night atlas at game scale for clipped edges, then inspect the full course for
road clearance. Compare identical signed tracks and grids with
`qa/scene-check/run.mjs --view race --measure`. Steady-state WebGL counts
help catch extra draws and uploads. Verify sustained 120 Hz separately on the
target device while driving, including cold chunk boundaries.

### Zone artwork is not manual prop artwork

A zone's automatic objects must not use any manually placeable prop sprite
or tree atlas cell, including aliases with different feature names, or
another environment's manual props. Use independent zone artwork and
register the real binding with the normal-map and paint contracts.

The authoring audit in `qa/visual/zonePropArtworkAudit.ts` inspects all declared
rules, including dynamic habitat alternatives and thumbnails. It compares
bitmap sheet URLs and cell coordinates with the manual scenery and shared tree
atlases. Any overlap fails the audit. Procedural plantings, logs, boulders and
playroom toys use analytic relief from `zoneArtMaterials.ts` and are composed
into the same bounded stamp cache as the independently authored zone bitmaps.
The atlas gallery shows variants at world scale in daylight and at night.
The zone artwork import test follows static imports and re-exports through
presentation and Phaser helpers. It rejects access to manual sprite files and
manual resolvers, including renamed imports. Keep type-only dependencies
explicit and use the dedicated zone sheet readers.
