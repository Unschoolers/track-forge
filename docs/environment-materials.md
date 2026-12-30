# Environment materials for Grass, Desert, Cityscape and Kids’ Room

## Design intent

Each environment should be identifiable from its material treatment at **driving zoom**, not only from props or a background color. This is presentation only; authored points, surfaces, grip, acceleration, AI, terrain elevations, water hazards and saved-track versions are unchanged.

| Setting | Ground | Road materials | Terrain treatment |
| --- | --- | --- | --- |
| Grass | Meadow blades and clover | Charcoal asphalt, brown loam, fractured blue ice | Green earth mounds and natural water |
| Desert | Golden wind ripples | Dusty asphalt, orange clay, turquoise ice | Sandstone slopes and turquoise oasis with sand-colored shoreline |
| Cityscape | Mixed-size limestone pavers with chipped edges and moss | Slate asphalt, compacted gravel, blue-gray ice | Concrete embankments and blue-gray canal water |
| Kids' Room | Blue carpet, hardwood, knitted wool and quilt, with starry night overlays | Stitched tape, torn kraft paper and twin cyan rails | Ruled notebook, walnut table and a blue pool |

## One visual authority

- Use `getTrackEnvironment(id)` for ground palettes, deterministic tile art, terrain colors and props.
- `roadColorsForEnvironment(id)` supplies visual road colors without modifying the authoritative `SURFACE_SPECS` physics records.
- `environmentRoadStrokes()` is the single source of distance-anchored road markings shared by Phaser editor/race rendering and Canvas flyover. The previous `kidsRoomRoadStrokes()` implementation remains the Kids' Room specialization.
- `createGroundTileRandom(variant, salt)` generates repeatable world-tile grain. Material tiles are baked once per environment, lighting and variant, rather than generated on every rendered frame.
- Editor, race and flyover use the same base ground color. Preview/flyover retains its simplified hill rectangles; the race uses the authoritative terrain mesh and shading.

## Track scenery

The editor, test drive, race and flyover use the trees and props placed on the
track. Drawing or changing a road leaves the surrounding ground clear for the
builder. Ground textures, curbs, lights and driving signs are separate from
the prop list. Earlier automatic props were never stored in track files.

## At-grade junction markings

The road ribbon and bitmap atlas own the junction surface; a marking-layer
polygon must never cover their material. Race and editor suppress decorative
center dashes and curbs that intersect the canonical at-grade polygon
(including stroke width). The spatial mask is built once per committed road
path; bridges and authored timing markers are not suppressed. The mask
omits whole decorative segments rather than clipping individual stroke
fragments. No physics, track data or per-frame drawing work changes.

### Paved circuit paint

Grass (Meadow) and Desert use warm-white edge stripes on paved ground
sections, regardless of route kind, age, splits, weather or renderer. Their
center dashes are suppressed in the editor, test drive, race, flyover and
vector overview. At-grade crossings and the overlapping entry/exit sections
of split arms remain unpainted. Cityscape and Kids' Room keep their themed
markings; dirt, ice and elevated structures retain their distinct treatments.
The same ribbon geometry and paint colors feed baked and vector
presentations, with authored decorations still above the decorative paint.
Snow and rain can cover or tint markings naturally rather than selecting
another style. On atlas-backed races without splits, ordinary apex curbs use
a darker bevel inside the original strip in the existing culled curb batches.

## Race material fidelity

Base ground swatches are already baked at 256 pixels per 256 world units.
Race-only sparse road, water, elevation and bridge tiles are baked directly at
their final atlas resolution (up to 510 pixels per 256 world units) within the
existing 128 MiB page budget, including gutters. Large tracks may still use a
lower resolution to stay within that cap. Editor and bitmap previews share the opaque road base, texture and edge paint,
retaining their existing bounded native tile cache. The simplified flyover uses
the same ribbon markings and palette without high-resolution race atlas bakes. No texture baking or eviction occurs while driving.
Race diagnostics record canvas backing dimensions, CSS dimensions and device
pixel ratio to distinguish source detail from display upscaling. High-DPI
canvas changes require separate camera, input and physical GPU validation.

### Editor canvas density

The editor uses a bounded, editor-specific backing ratio: Low is 1×, Medium is
up to 1.5×, and High is up to 2× device pixels. This keeps Medium and High
visibly distinct on high-DPI phones without letting device pixel ratio grow
canvas fill cost without a cap. Camera and pointer coordinates remain in the
logical CSS-pixel viewport. The cap bounds pixel work; Android frame pacing and
memory still require device measurements.

### Multi-level hill presentation

The terrain mesh passes its existing height and directional shade samples
to the tile painter. Each environment supplies ground, a 24-unit terrace
and a 48-unit summit. Height within the terrace controls exposed layers.
A soft rim follows the upper mask even on a direct rise whose steepest
face falls between samples. The upper shadow stays inside the lower hill.
Snow covers colored layers while retaining the directional shading.
Vector and flyover views keep simplified height colors.

## Race prop occlusion

In races, `src/phaser/rendering/sceneryHeight.ts` classifies each painted
zone feature and manual prop. Crowns, roofs, crane assemblies, spectators,
large rocks and upright toys cover ground cars and their lower effects.
Low planting, logs, stones, flat toys, paving, room floors and separate
shadow layers stay underneath. Bridge decks and elevated cars stay above
the tall scenery. This ordering affects presentation only. It leaves track
files, placement, collisions, replays, the editor and flyover unchanged.

Projected tops use their existing meshes and sprites. Old Town and freight
lots split the fixed roof from the paving so the moving roof fittings stay
above both. In still modes, complete stamps follow the feature's layer,
including any shading painted into the stamp. A tile with both layers packs
two independently clipped frames into one texture. Both frames and gutters
count toward the existing 22 MiB cap. Both share the same crop, culling
window and lifetime. Prepare them before the countdown.

The bridge outline also marks the local player when the car centre is inside
a tall object's approximate core. Query the current zone tile and a spatial
index of authored props. Avoid pixel readbacks or whole-track scans during
driving. This cue does not reveal opponents or ghosts.

## Performance and compatibility

- Do not allocate material textures or strokes during physics steps or editor pointer movement.
- Keep 256-world-unit ground tiles, eight shared cached variants and day/night materials. Compact/mobile windows retain the 64-visible-tile limit. Desktop-size viewports (at least 1 megapixel) can draw up to 768 **reused sprites** to keep grass/sand/concrete/carpet visible from HD through 5K; this does not create 768 new canvas textures.
- The conservative tile budget uses the largest *rotated* bounding rectangle rather than the diagonal squared. This keeps the material visible when driving, panning and rotating, and only falls back to the base terrain color at extreme race/flyover overview scales (such as 8K full screen). The editor instead uses the bounded repeating ground pass described in [high-resolution ground textures](high-resolution-ground-textures.md). Physics and race-camera zoom are unchanged. Validate frame pacing on low-end desktop GPUs before expanding the limit further.
- Road mesh preserves the painter order across direct and batched renderers: edge, road fill, then subtle detail. Large tracks are capped at 64 ribbon batches with independently culled material layers.
- The flyover precomputes the decorative road strokes once per preview session and only paints visible sections per frame.
- Marks are sparse and limited to 32 repeat intervals per segment, including malformed/degenerate segment handling. They stay within road width.
- No schema migration, texture asset downloads, new gameplay properties or extra per-frame physics operations.

## Verification

Automated: `tests/phaser/environmentMaterials.test.ts`, `tests/phaser/raceRoadRibbonCulling.test.ts`, `tests/phaser/environmentPresentation.test.ts`, and `tests/ui/raceFlyoverRenderer.test.ts`.

Manual/device review: race, editor, and flyover for all three environments by day and night, both zoomed in and out, and representative large tracks. Check especially tiled-ground seams, corners/intersections, overpasses, road-surface readability, screen contrast, night light visibility and Android frame pacing. A green browser CI run alone does not certify physical Android GPU frame time.

Rollback: revert the presentation changes. Serialized tracks and physics need no conversion.

## Meadow visual proof of concept (2026-11-24)

The first three presentation phases are deliberately independent of the domain:

1. **Repeatable materials**: the existing baked grass canvas tile and bounded
   cache remain the base. Meadow's road material is a 192-unit procedural
   vector tile (eight 24-unit cells), mapped into along/across-road space.
   Closed circuits fit an integral number of repeats; lane markings and
   curbs remain separate. No new GPU texture or rasterization per frame.
2. **Organic groundcover**: automatically compose low vegetation, wildflower
   clusters, moss and exposed soil from deterministic padded-tile art.
   Decorative patches are not obstacles, road surfaces or save-file entries.
   Solid trees and manually placed props retain their current authoring and
   physics. This avoids visually misleading newly generated collision hazards.
3. **Water transitions**: four nested sand/damp-bank/contact-highlight bands
   share the actual water contours. The flyover uses the same contour rings
   and even-odd water fill, including islands. Bounds include the wider bank.
   The centerline still marks the physical water boundary.

### Generated bitmap integration

The Meadow art now uses two locally bundled WebP atlases derived from the
generated concept artwork: a 192×192 atlas of four 96×96 materials and a
128×128 atlas of four 64×64 alpha sprites (mud, flowers, low shrub cluster,
overhead pine). These are intentionally small first-pass mobile assets, not
the final 512px production master. The source swatches were cropped without
lane paint, periodically blended at opposing edges, and compressed. Mud and
flowers have feathered alpha; shrubs and tree use the overhead sprite art.
Boot decodes both atlases before scene creation. A load or dimension error
reaches the existing retry screen instead of silently disabling the art.

The base texture repeats with identical phase across ground tiles, with
seeded transparent patch placements. Authored trees retain their existing
footprints and shadows. Road material sprites use canonical ribbon quads
and local along/across-road repeating patterns; markings remain on a
separate layer. Sand and foam bitmap bands are tinted from the dirt and ice
swatches and clipped to the existing water boundary stroke. Editor, race
and flyover use the same bitmap tile painter. Each bitmap layer has a
48-tile canvas cache and no more than 48 live GPU tiles, explicitly removed
when no longer visible or when scenes close. Extreme zoom/over-budget
views and live editor drawing gestures keep the established vector material
fallback. Large editor tracks retain raster caching with separate base and
decoration captures to preserve depth order.

Meadow is the reference environment; the other three supported themes
preserve their existing materials. A separate Beach environment is not
introduced. Individual scenery props beyond the authored pine remain vector.
Visual approval at driving zoom, day and night, and physical Android frame
pacing remain release verification requirements. Rollback is a
presentation-only revert; no serialized track changes.


### Water and elevation by environment

| Environment | Bank and water | First terrace | Upper terrace |
| --- | --- | --- | --- |
| Grass | Damp soil and pale green shallows | Grassy bank | Mossy rock face |
| Desert | Pale sand and a turquoise oasis | Dune | Sandstone layers |
| Cityscape | Dark quay edge, broken reflections and oil slicks | Concrete embankment | Retaining wall |
| Kids’ Room | Glossy blue pool | Ruled notebook and page edges | Walnut tabletop and rim |

During baking, each water tile samples the nearest shoreline on a two-unit
grid with one extra sample on every side. World position varies bank width,
wetness and the transition to deep water. Meadow's offline-baked 1024 × 1024
water swatch softly blends twenty-five seeded, wrapped transforms of the
original Meadow artwork with a quieter emerald/turquoise depth field. This
retains its painted detail without the old single 256-unit curl pattern or
dense scratch-like highlights.
It samples at the same two texels per world unit as the other water swatches
but doubles the repeat span to 512 world units; the same canvas is reused for
day and night. The other themes retain their original 512 px swatches. The new
104 KiB bundled asset adds 3 MiB of retained decoded material backing but no
additional race atlas region, render pass or per-frame draw. Regenerate it
with `node scripts/generate-meadow-water.mjs` from the unchanged
`terrain/water.webp` source atlas (offline ImageMagick with WebP).
The canonical water mask clips the water, reflections and slicks. The flyover
fills those same contours with the even-odd rule so islands and narrow channels survive at preview scale.

At the existing Medium/High WebGL gates, clear daytime water can show up to
twelve pooled directional wavelets beneath roads and bridges; rain uses
expanding ripples by day and night. Each uses one tiny, once-cached feathered
texture (64 × 24 and 48 × 48 pixels respectively). Seeded world anchors keep
their phases and remain selected until they leave the padded visibility window;
new candidates only fill vacancies. Race time drives the crest shimmer or
expansion and freezes on pause. The twelve-sprite cap, shoreline containment,
Low/Canvas, clear-night, snow and reduced-motion behavior are unchanged.

The bitmap painter selects the plateau swatch, slope swatch and lighting
from the nominal level of each face. Higher faces draw last. The rounded
hill mask, road-aware slopes and water hazards retain the existing
[terrain elevation](terrain-elevation.md) contract.

### Organic ground variation across environments

Desert uses sand, gravel and dry grass. Cityscape has worn pavement,
hairline cracks and moss. Both use six bounded patches per tile, with
placement seeded by the tile variant. Kids’ Room keeps the carpet clear
by day. At night the same tile seed aligns luminous stars, moons and
constellations across the carpet and brushed materials. See the
[room palette and brushes](kids-room-environment.md).

Cityscape's unpainted ground uses irregular limestone slabs that wrap across
both edges of the tile. Mineral grain, chips, fine cracks and sparse moss
are baked into the 1024 × 1024 diffuse texture. The 512 × 512 normal map
uses the same wrapped sampling as the full world bake. Regenerate both
alongside the three City brushes with `python scripts/generate-city-paint.py`.
Check the four pairs with `python scripts/validate-normal-maps.py --city-paint`.

The shared ground bitmap painter bakes the overlays into the existing
eight cached tile variants per environment and lighting, not a new layer
or live scenery. Editor, race and flyover share this painter. No extra GPU
textures beyond the existing tile budget, collision objects, physics
changes or save data. The underlying swatches are reused; the procedural
color overlays provide broad variation without new asset downloads.
Physical-device art and frame-pacing review remains required.


### Road texture variation

All four environments bake three longitudinal variants from each of their
street, dirt and ice swatches at boot. Mirroring, periodic offsets and a
quieter blended variant preserve material direction and palette while
breaking the prominent repeating features. Smooth joins also blend the
last variant into the first. A full strip repeats roughly every 288 world
units rather than 96; closed circuits fit an integral number of strips.
The canonical path distance anchors the same pattern in editor, flyover
and race. Existing lane paint, curbs, terrain textures, physical surfaces
and the 48-tile cache budget stay unchanged. These are derived variants,
not new independent paintings; visual approval at driving zoom remains
required.

### Changes of road material

When the surface changes, the editor and race blend the actual material
strips for up to 26 world units on each side of the boundary. A single seeded
alpha mask breaks up the edge with grain and streaks. Adjacent tiles reuse
up to four 256px patches per active road layer (1 MiB raw RGBA). Uniform
roads never allocate the mask or patches. The painter keeps
the original texture phase and overlaps adjoining base and material fills by
one world unit to avoid fine lines between antialiased samples. Lighting,
snow and rain use the same source textures as the rest of the route.
A baked gradient carries the shoulder palette between samples. Rain reflections
taper at the edge of asphalt and the wet mask blends dirt and ice finishes.
Neighboring wet polygons overlap by one mask texel, capped at half a sample.
This keeps subpixel gaps from reading as another material. The overlap stops
at gaps between grounded sections. The wheel spray test still uses the
original grounded asphalt quads.

The visual plan is cached by road path. Its intervals wrap around a circuit,
stop at open ends, shorten between nearby changes and follow split arms
independently. Decks share the road samples. The vector renderer and flyover
interpolate the same day or night palettes. The flyover samples dense
courses within its 1,200-section budget, shared across the route and splits. Surface markers, vehicle grip,
AI, ghosts and lap verification continue to use the original road data.

### Generated scenery sprites

Five active manual prop and tree sheets contain 88 authored 256px cells.
Five eight-column sheets cover the four appearances of each of 18 prop kinds
and four tree seasons. Kids’ Room zones also use 16 decorative toy cells and four recolorable plush silhouettes.
All four Cityscape props use overhead plans. Shelters show the canopy and boarding edge, bins show the lid and hinge,
and houses and towers share their weathered roofs with [painted districts](meadow-zones.md).
The continuous ground texture uses worn flagstones with repair seams, small weeds and drain grates. Industrial streets combine the unmarked road strip
with worn concrete and a warm tint. Parking markings stay on the ground brush.
The editor combines the saved cardinal facing with the rotation angle and offers a default orientation. Roofs stay fixed in the world as the camera turns.
At night the shared presentation plan adds warm entrance light to houses and bus shelters and cool light to commercial buildings.
Kids’ Room toys rotate in world space. Every
cell includes a transparent gutter. Boot validates dimensions before making artwork
available to the editor, race and flyover. Lossy RGB compression and full
alpha preserve sharp edges while reducing the packaged atlas size.

The Props tool starts on **Random**. A coordinate hash selects the same
appearance at the same position in the editor, race and flyover. A drag
keeps that frame until release. Choosing one of four artwork previews pins
the frame for subsequent placements of that family. Tap a placed item to
edit it independently, including returning to Random. Tap empty ground or
close to resume the brush. Reset restores size and orientation while keeping
the appearance. Switching tree season uses the corresponding canopy number.

The dashed outline and pin mark the variation a placed Random item is using.
Tap it to keep that look when moving. **Copy** captures that exact artwork,
direction, rotation, size and tree season without editing the source. Tap
empty ground to stamp each copy in a separate undo step. Tap an existing item
to inspect it, or choose **Done** to resume the previous brush. Copy mode is
temporary and never goes into a saved track.

New Random trees, shrubs and flowers vary from 90% to 110% size in 5% steps
and tilt by up to 15 degrees. Random cacti vary in size and flip horizontally.
These transforms use separate deterministic placement samples. They are
authored once. Moving, pinning or changing the season keeps the transform.
Fixed brushes and copies skip this step.

The optional integer `variant` on an authored tree or prop ranges from 1 to 4.
Random omits the field, so existing tracks keep their artwork selection.
City props and the blocks, plush animals and dinosaurs in Kids’ Room can carry
an optional `facing` of `north`, `east`, `south` or `west`. Other prop kinds
ignore this field on import.
The authored decoder validates appearance separately from the race decoder. Missing
or malformed values use Random. Older clients can omit the field on resave.
An appearance change preserves the creator ghost. Signed rematches display
the signed artwork, including when the owner has since chosen another frame.
Appearance stays outside the existing inbox course ID. Signed bytes
still cover each choice and explicit imported values must match them.
When racing an identical verified Discover publication saved by an older
client, missing appearance is restored for the race without rewriting its
read-only library entry.

Cacti and rock spires stay upright as the camera turns. **Flip** changes their horizontal
facing, stored as 0° or 180°. Existing rotations from 90° inclusive to 270°
exclusive display mirrored without rewriting the saved angle. Overhead toys
and Cityscape props keep their full rotation and add the saved facing to
the angle. This includes the Random selection during a drag.
When overlapping touch targets include a directed prop, the editor prefers
a painted pixel over transparent padding. If neither is painted, the original
nearest-center order still applies. Single targets keep the full touch margin.

Arrows orient a toy face or locomotive nose on the map. The editor
uses north up. The same frame and authored heading are used for the
race, editor hit testing, reflections and flyover at every camera angle.

Editor, race and flyover share the same visible-scenery render plan.
Authored props and trees paint above the road surface and lane stripes, so
foliage can overlap the shoulder naturally. Ground cars pass beneath tall scenery as described in
[Race prop occlusion](#race-prop-occlusion).
Existing placement radius, stable identifiers, day/night contact shadows,
selection/drag/undo semantics and terrain physics are preserved. The
shared tree retains the existing canopy size and terrain-projected shadow.
Phaser registers one named-frame texture per used atlas and lighting,
reuses live visible sprite objects, and releases the sheets at scene shutdown. Canvas flyover draws the same cells with the same size. Vector
art is retained for pre-boot/component-test presentation. The editor
previews crop the same sheets without extra texture uploads. On selection,
the camera uses measured HUD bounds to reveal occluded objects at the current
zoom. Check mobile portrait and landscape views and Android frame pacing.


### Themed bridge materials

All four environments share the canonical bridge geometry and its
existing terrain/local-ground shadow modes. Meadow has timber rails and
mossy stone supports, Desert has warm sandstone parapets, Cityscape has
steel rails and concrete supports, and Kids' Room has colorful toy-block
rails and supports. Distance-anchored posts and railing hardware
add character without modifying the selected street/dirt/ice surface.
Pier placement checks the lower road and water before adding a foot and
its contact shadow. A raised lip and chevrons mark only the launch end.
They follow the canonical jump direction when the start reverses.
Day/night palettes affect only presentation.

The elevated deck now uses the very same generated road texture strip,
variation count, world width and canonical path-distance phase as the
ordinary road. A sparse bitmap overlay paints the road surface, seams,
lane markings and rails. Two optional bounded tile caches separate shallow
ramp approaches (below ground vehicles) from the higher deck (above them).
Each reuses the existing 48-tile limit; tracks without bridges allocate
neither. The original vector artwork remains as a themed fallback when
zoomed out or during editing. Rails are included in the bitmap overlay
to preserve their appearance even when the editor combines vector
decorations into its static raster. The race keeps its existing wall
and upper-car depth ordering. The flyover uses the same geometry and
material commands and overlays. Its existing simplified all-cars-on-top
preview behavior is unchanged. Environment switches invalidate editor
world artwork, but not the underlying geometry contract.

No bridge heights, grip, clearance, collision, recovery, track formats or
authored points are modified. Visual/device verification remains required.

### Race-speed road cues

Race and flyover road ribbons add repeated material-specific edge slashes where
the authored surface changes, and paired amber bars with endpoint studs on the
ground approaches at overpass entry and exit. Each ground cue includes an arrow
pointing toward the raised section. The marks follow the sampled road gate
tangent and stay inside the driving surface. Night uses brighter contrast; the
geometry is baked into the existing bounded static marking batches. In race,
only the player's next authoritative timing
gate is emphasized; other recovery markers remain subdued. The active marker
updates when the gate changes, not on every draw frame. No implicit gate,
physics or track data is introduced.

### Organic shoreline geometry (first slice)

The authored terrain grid remains the save and editor representation. The
compiled terrain surface now bevels eligible water/grass corners by up to
45% of a cell. Single-cell rings, diagonal contacts and junctions touching
hills retain their original boundaries. The same corner cuts are used by
material lookup and the contour consumed by the vector, bitmap and flyover
renderers; there is no separate visual-only water hazard.

The shared terrain tessellator now fills angled scanline trapezoids rather
than midpoint rectangles. It still emits the original bounded quads for
orthogonal hills and retains bitmap spatial indexing, cache and LOD limits.
No new textures, per-frame mesh generation, save fields or dependencies
are introduced. Existing saved tracks may have slightly different water
hazard boundaries at grass corners; existing record validity and Android
frame pacing must be assessed before release.

Hills and their elevation sampling are unchanged in this slice. Native
Phaser Earcut, curved (rather than beveled) shoreline segments and hill
smoothing remain follow-ups: the shared bitmap painter needs bounded
triangles, and importing the full Phaser runtime into headless geometry
tests would break the separation of responsibilities. Revert this slice
to restore the original terrain geometry without a save migration.

### Editor terrain cache ownership

Water and hills now have independent scene-lifetime bitmap owners. Road edits
and live road gestures preserve unchanged water canvases, GPU textures and
pending uploads. Hill art is reconciled when authored terrain or appearance changes, or the
sequence of road segments potentially influencing hill slope blending changes. A conservative spatial corridor test includes
added, moved and removed segments and the closing edge of a circuit.
Road surface and bridge metadata do not influence that hill field.

Road and bridge presentation keep their existing committed-geometry rebuild
and vector gesture preview. The vector terrain underlay shares the same
hill-influence invalidation rule. Editing near hills recomputes the canonical hill mesh and tile index at
commit, but compares the exact ordered painter inputs of each resident tile.
Only changed or removed tiles lose their GPU textures; unchanged tiles are
reused. Coarse tile identities resolve from their complete world group before
the replacement viewport is selected. Terrain brush gestures also retain the
committed cache for reconciliation when the theme and layer allocation stay
unchanged. Pending old-source work is canceled. During a slope-changing live
gesture, retain the committed cache but show vector terrain until commit or
cancellation. This is regional GPU invalidation, not regional mesh compilation.
The original 48-tile combined terrain cache budget remains: mixed terrain
allocates 24 tiles to water and 24 to hills, which may cause earlier vector
fallback at wide zooms. Race and flyover bitmap composition are unchanged.

No save or physics changes. Component tests cover cache retention, real
terrain changes and hill influence; Android profiling remains required.


The cache lifecycle and tile reconciliation apply to Meadow, Desert,
Cityscape and Kids' Room through the shared environment art lookup. Water
and hill layers reveal newly requested tiles together once all required
textures are resident. During a pan, already visible tiles that remain in
the same world-size window stay visible; a zoom LOD change never overlaps
old and new tiles. Up to eight nearest surrounding prefetch candidates fit
within their respective budgets. Road and bridge layers retain the original
coherent-window policy from PR #457. Newly exposed areas and live gestures
may temporarily show the vector underlay; no synchronous upload burst or
extra race rendering work is introduced. Component regressions exercise all four environment IDs.

### Regional editor hill mesh compilation

The editor owns one regional terrain mesh cache shared by the vector
underlay and bitmap hill painter. Immutable contour identity retains
water tessellation, shoreline rings, water ripples, hill shadows and
full/overview hill quad geometry. Terrain edits discard these dependencies.

For road-only edits, the authoritative road-distance index exposes a
rendering identity for each spatial bucket neighborhood: exact ordered
segment endpoints, in the same traversal order as the existing nearest-road
query. Elevation samples at quad centers remain valid while that identity
is unchanged. Changed neighborhoods resample lazily; both full and overview
detail use the same bounded cache for the current terrain. No physics query
or road slope formula is modified. Scene shutdown clears the cache.

The final presentation batches and bitmap index are still assembled globally
to retain canonical ordering, coverage, plateau merging and budget checks.
This phase avoids repeated tessellation and unrelated elevation evaluations,
not all CPU work. The regional GPU tile reconciliation from the previous
phase remains in effect.

The same path serves Meadow, Desert, Cityscape and Kids' Room. Tests compare
incremental and cold compilation output, verify undo and terrain-edit
invalidation, preserve static triangle identity, and require fewer than one
quarter of the original elevation evaluations for a local edit on a
2,700-cell synthetic hill at each detail level. This is a regression target,
not a measured Android FPS claim. CI and physical-device profiling are
required before release.

### Rounded hill bitmap presentation

The painter smooths a padded, world-aligned field of mesh samples and
uses it to blend slope detail, light, shade and terrace coverage. It
feathers projected shadows at the current tile resolution. Adjacent tiles
share edge samples. Existing tile keys still limit invalidation to affected
regions. The vector overview uses the original mesh.

Check an island, a narrow channel, both terrace heights, a direct climb
and a hill beside water in the editor, flyover and race. Drive above and
below a crossing and reverse a jump. Compare cold baking time and steady
frame pacing on physical Android before release. This presentation change
can be reverted without changing tracks or replays.

## Persistent tire paths

Clear, rain and snow races share the existing snow tire compression renderer, capsule brush, world-space chunk cache and framebuffer pool. Grass uses compressed green paths, desert sand uses warm grooves, dirt and wet mud use earth-colored ruts, and Kids' Room carpet uses navy compression with a brighter blue edge. Cityscape ground and paved roads stay clean in ordinary driving; braking or sliding adds subtle rubber marks. Wet paved marks fade faster. Snow coverage retains its original palette and persistence. The marks are visual approximations, not dynamic deformation of individual fibers, grass blades or sand grains.

Both rear wheels of all rendered race vehicles use the same distance-based sampling. Water, flight, structures, recovery discontinuities and material changes break trails; road contacts use the existing local grounded ribbon geometry. Marks persist in world coordinates, are below cars and scenery, and progressively fade with material-specific cadence (carpet faster than sand). No track serialization, grip, AI, network protocol or RNG changes.

All materials together share a maximum of 48 active 256-world-unit chunks, at 256px High or 128px Medium/Low, with at most four dirty flushes per 1/15 second and two fade updates per flush. WebGL uses the existing recycled framebuffer pool; Canvas uses the existing fallback. Clear weather creates no rain/snow/flash graphics. A chunk is allocated only when a mark is produced. Static budget parity with snow does not establish clear-weather FPS parity; compare matched runs on grass, desert, city and Kids' Room by day/night and all qualities. Physical GPU performance and art direction require device validation. Rollback is presentation-only.

## Automatic roadside turn signs

Race scenes derive direction-specific warning boards from the canonical sampled road path at creation, replacing the previous DOM turn arrow. The presentation-only detector groups sustained heading changes of at least 30 degrees and classifies curves, corners, hairpins and closely spaced opposite turns. It tries positions before each bend on either verge, rejects road overlap (including disconnected road arms), sampled wet or elevated ground, authored scenery, trees, lamps and overlapping signs. If no location is available, omit the board. Boards are 40 world units wide and follow the approach tangent. A race with signs builds one padded 256 × 256 sheet of four arrows, mirrors each left turn and culls nearby images as a group. The scene releases the sheet at shutdown. They do not alter track files, collision, scoring, replay, AI or multiplayer data. No sign is generated per frame. Device review must confirm readable arrows and sufficient approach distance on small mobile screens in both directions and at night. The placement is conservative and may omit signs on crowded or short approaches.

## Ground and road artwork

The bundled art uses one 1024 × 1024 ground tile per environment and a 768 × 256 road sheet with street, dirt and ice cells in that order. The new artwork was generated from original material descriptions and packed offline. Replace the corresponding ground and road normals together with the diffuse sheets using the offline generator in [normal-map lighting](normal-map-lighting.md). Keep unrelated generated maps out of the change.

Medium and High draw the full ground tile every 256 world units. Race roads share the 128 MiB bitmap atlas budget with terrain and bridges. Each 256-unit tile can use at most 510 pixels per side. Larger tracks can use less. Check a real race before raising source resolution.

## Daylight and contact shadows

Existing tracks pick up the lighting pass automatically. At artwork load, each environment grades its daytime ground and road materials. Meadow combines cool moss and dry yellow grass on the ground. Water, sand and roads retain their separate finishes. The road shading goes across the strip so it follows bends without a seam at the end of a repeat. Night uses its existing tint over the new road finish. The Medium and High daytime race ground bake warms sun-facing normals and cools shaded ones.

Phaser reuses the source silhouettes of the manual scenery frames. Each environment and the shared trees get one lazy, softly filtered 40px mask per frame. The five sheets together use 550 KiB of raw RGBA pixels, excluding backing canvases and driver overhead. Two pooled quads per visible prop replace its daytime ellipse. Trees retain their existing terrain projection and separate static batch per 512 canopies in WebGL races. The restrained seasonal tint and the stable artwork choice remain independent. Each daylight crown shades the two corners facing away from the sun in world space, accounting for sprite rotation. Snow and night retain uniform corner colors. The selected frame is used for the canopy or prop, its matching shadow, weather and wet reflection. Because every family already has four distinct frames, snowfall now bakes a distinct deposit into each cell instead of replicating whole atlases four times. Night keeps its short shadows. Grounded vehicles reuse the existing soft chassis mask. The flyover remains a simplified Canvas preview. Between changes of elevation, Phaser counter-rotates only the cached upright images and their daylight masks. Night contact shadows and the wet reflection bake remain in world space. Collisions and simulation RNG are unchanged. The 88 original cells take 22 MiB of decoded RGBA. The 48 active elevations add 12 MiB, for a total of 34 MiB. The two archived house and tower elevation sheets stay out of runtime registration. Only used sheets get GPU textures and baked lighting. Canvas crops are capped at 40 cells, and scene shutdown releases registered atlas textures.

No new authored placements, physics, track fields or gameplay lights are required. Revert the presentation changes to roll back. Compare matched daytime races at Medium on a 120 Hz device, including sparse desert and dense city tracks. Inspect frame intervals during camera movement as well as first-load costs.

### Daytime light and road edges

The editor, flyover and race sample one world-aligned light field on the eight cached ground tiles. Roads, terrain and bridges use the matching crop with source-atop compositing. This preserves coverage at shorelines and cutouts. The artist sheet supplies dappled grass, dune shade, architectural shadows and window light in that order. Kids' Room uses 55% of the original field opacity to keep window light secondary to real scenery shadows. Meadow omits the artificial canopy-shadow field after matched full-HD driving comparisons: the existing grass diffuse and normal detail, actual tree and prop shadows, and road shoulders remain intact. Cityscape omits the artificial building-shadow field altogether; its pavement relief, actual authored-prop shadows and road shoulder material remain intact. A 32 KiB periodic diffuse wear mask with shared edge samples adds restrained warm stone variation to the eight existing daytime ground tiles only. It is not a projected shadow and adds no texture upload or drawing during driving. Desert and night are unchanged. Scenery gets local edge highlights once when its daytime atlas is registered. Existing vehicle lighting and paint finishes stay independent.

- `daylight.webp` is 512 × 1040. Each environment occupies two rows of four 128 px cells with a two-pixel wrap gutter above and below the field. The repeat spans 1024 × 512 world units. Negative tile coordinates wrap into the same field.
- `shoulders.webp` is 512 × 1024. Each environment has a pair of directional 64 px strips with transparent outer gutters. The offline artwork uses soil and clover, desert gravel, city gutters and molded toy edging. Along the road, repeats fit the full circuit length. Both verges paint under the lane texture and clip to land using the authored contours. Bridge and jump spans skip this pass.
- Both sheets are daylight bake inputs. The race still uses its existing eight ground frames and 128 MiB road and terrain atlas limit. The sheets and extracted strips cost about 6 MiB decoded RGBA during preparation, separate from atlas memory. No extra full-screen pass or per-frame geometry is needed. Night and snow keep their own materials. Daytime storms inherit the daytime base beneath their existing effects.

For review, lock the track, seed, car positions, zoom and quality. Compare the baseline, lighting alone and complete result. Check seams at negative coordinates, the start stripe, crossings, narrow shorelines and changes of surface. On Galaxy S25 at Medium, measure frame intervals during sustained driving against the 8.33 ms budget. Report first-load time separately.
