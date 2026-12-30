# Terrain elevation

The editor paints absolute ground, level 1, level 2, or water using one undoable
stroke. Ground and water have height zero. Legacy `hill` cells remain level 1;
`{ kind: 'hill', level: 2 }` raises a cell to the second level. Each level is
24 world units. Level-2 cells can touch ground or level 1, and painting level 1
over them lowers those cells. Existing grid limits and immutable terrain
revisions still apply.

The compiled terrain surface is the single height and gradient authority for
the editor, road profiles, rendering, and vehicles. Its first slope uses all
hill cells; its second uses level-2 cells. Both contributions are continuous at
their boundaries and use the existing road-aware slope lengths. A direct rise
from ground to level 2 combines both slopes and may be steeper than one level.
Water remains a ground-level hazard. The level-two boundary index is compiled
only when needed; ordinary level-one tracks use the existing terrain path.

All four environments use the shared geometry, bounded terrain tile caches,
and their existing textures. The upper-slope boundary adds a relief edge and
world-aligned shadows in bitmap views. The upper terrace casts onto the
lower hill. The ground shadow also reaches across the water. Both projections
use nominal level heights. The two terraces retain distinct materials inside
the rounded hill outline. Vector and flyover views retain their level colors.

On grass and desert tracks, the bitmap painter samples adjacent water cells
along each hill contour. It rounds the shared edge between cell midpoints
and bakes wet rock, contact shadows and small foam flecks into the terrain
tiles. The split editor draws these details on the hill layer. Samples use
world coordinates to match across tile boundaries. The water hazard, elevation,
road profile and saved terrain cells retain their original geometry.

Roads and terrain use geometry-derived directional diffuse lighting. The
terrain gradient and the road's longitudinal grade (projected onto the world
tangent) define surface normals. The fixed light points opposite the existing
cast shadows. Grade lighting is relative to a flat surface. Elevation adds a
separate lift even on a plateau. Reversing the route preserves both effects. Day uses warmer
highlights and stronger shadows; night uses cooler, restrained ambient relief
without replacing headlights or adding a global shade. Bitmap and vector road
passes share the lighting policy, including bridge ramps; hills reuse their
existing cached material masks. The fixed direction does not require per-frame
texture baking or new GPU textures. Moving light and cross-slope road normals
are outside this slice. Geometry, collision, physics and persistence remain
unchanged. Verify day/night editor and race on Android before release; revert
the PR to roll back without a data migration.

## Race relief

Medium and High WebGL races with motion enabled use the two hill contours
in every environment, even without a painted zone. Each environment has
a day and night palette. Snow, Low, Canvas, reduced motion and static views
retain the baked hills.

| Environment | Level 1 | Level 2 | Above the rim |
| --- | --- | --- | --- |
| Meadow | Soil, roots and trailing ivy | Fractured stone and windblown flowers | Butterflies by day and fireflies at night |
| Cityscape | Concrete panels, amber beacons and spinning fans | Glass trusses, fans and cyan beacons | Patrol drones with four turning rotors |
| Desert | Sandstone, cactus blooms, yuccas and rolling tumbleweed | Darker layered rock with turquoise seams and glints | Circling hawks and moving shadows |
| Kids’ Room | Ruled pages, bookmarks and spinning pinwheels | Thick paper stack with dividers and turning gears | Folded planes and moving shadows |

The renderer samples the two decorative contour sets at uniform intervals,
including the closing edge of each hole. It smooths the samples and tapers
the relief near roads using the same distance lookup as zone placement,
including split roads. The ground contact, crest, fixtures and flying objects move
by different amounts with camera position. All of them draw below the road
and structures. The renderer never writes to the height or material field.

Both levels share one 1,008 × 432 texture for the current lighting and one
mesh. The existing padded visibility window selects nearby contour sections.
A second check in camera space limits per-frame work as the view turns.
The mesh reuses its buffers and takes animation time from the race clock.
No hills in range means no terrace draw. A flat track skips the atlas. Shutdown removes the mesh and
texture. Water glints keep their existing lighting and weather rules.

For a visual check, open Danger Crossover and inspect the jump on the south
hill in day and night races. On the east side of the jump, the boulders
sit between the two banks. Look for a stronger shift at the upper ledge
as the camera moves past. Check that the approach remains clear, a pause
freezes the animation, and a restart leaves only one set of moving plants.
To compare other environments, use a disposable copy of the same geometry
with its own matching scenery. Check for clear shoulders during rotation,
including the outside of each flight path. Profile frame pacing on a Galaxy
S25 at Medium with the 120 FPS cap. The CPU cost of the terrace mesh alone
cannot confirm the full race frame budget.

### Two-level cliffs

Drive between two Level 2 hills at race zoom and close up. Pick a flower
at the edge of the rock or a divider in the stack of paper. Its mounting
point should stay on the same patch of the plateau as the car passes.
The base of the wall sits on the verge. Across the road, the opposite
wall disappears from the bottom up as the camera looks over its back.

At track load, probe for both slope contributions above the road surface.
Skip structural spans. Limit each cut against nearby shoulders, including
splits, and taper it into corners. A broad cut can expose 79.5 world units
of face before terrain projection. Its top samples the same triangle as
the summit. The renderer caches those weights once per shared endpoint.
During a race it projects only nearby cuts and reuses each position for
the face, its shade and any moving flowers. Without a projected surface
the top stays at its original position.

Both the exposed rock and the other three upper materials blend into the
plateau at the top. The contact shadow falls near the bottom. Both effects
are painted once into the existing sheet. Daylight directional shading
uses the gutter after the last animated detail.

Away from the road, overlapping natural slopes give the wall a broader
cross section while the top still follows its terrain anchor. A Level 1
shelf separating the two slopes keeps its regular step. Check a hairpin,
a road on top of a plateau and an isolated island. Verify that changing
direction keeps the shaded face on the same side of the world.

### Surface parallax

Meadow, Cityscape, Desert and Kids’ Room project the interior of each hill
in Medium and High WebGL races with motion enabled outside snow. The
renderer samples the existing terrain height in 32-unit cells and averages
adjacent samples at each grid vertex. Each open plateau uses one scale
across the entire view. Level 1 moves up to 3.25% faster than flat ground
and Level 2 up to 6.5% faster. Straight lines on a plateau stay straight
as they cross the camera centre. The physical heights remain 24 and 48
world units.

The scale uses the widest race view so camera turns and speed changes
do not change the magnification. Divide the lift (13 or 26) by the larger
of 400 world units and half the viewport diagonal at minimum zoom plus
two grid cells. This keeps visible displacement within the existing
culling margin on wide displays. Only slopes and shoulder transitions
interpolate between scales. Scenery anchors combine the three corner
weights once and use the same scale as the surface on every frame.

Only raised ground tiles use the mesh pool. They read the same atlas frames
and gutters as the flat tiles. The first and last rows of neighbouring tiles
sample the same world coordinates. Road clearance fades the shift to zero
before the shoulders, including split roads. The road, bridge and water
layers keep their original coordinates. Painted zones have their own
placement and animation and do not inherit this ground projection.

The regular banks, placed trees, props, ground shadows and cover cue follow points
on the projected triangles. Texture coordinates and anchor weights stay
fixed. Each panel shares its endpoint with the next. Fixtures use the
projected crest, so vents stay fixed under their rotating fans, cactus and
yucca roots keep their heading and pinwheels stay centred on their mounts.
Flying objects retain their own motion above the ridge. Night shadows and
entrance lights reuse ellipse geometry as the view crosses tile boundaries.
No extra texture page or per-frame texture bake is needed.

On the original Danger Crossover, move from the western tree at (521, 1236)
to the flowers at (748, 1460), then follow the eastern boulders by the jump.
Check the grass under each landmark as the camera changes direction and
look for cracks at tile boundaries. In the other environments use a
temporary copy of the same terrain with appropriate props. Watch both
levels and the jump from the same viewpoints by day and night, close up
and at race zoom. Check that light pools and shadows move with the surface
and that the animated fixtures stay attached. Pan across concrete joints
and ruled paper at fixed zoom and angle to check for bending or changes in
spacing. Profile a full Medium race
on the S25 before claiming 120 FPS.
Reverting this presentation change leaves tracks and replays intact.

## Persistence and sharing

Track model version 8 remains compatible: level 1 is represented exactly as
before, and level 2 adds the `level` field to hill cells. Track geometry and
race record identities include level 2 while preserving existing identities
for old tracks. Track expansion, storage, signed and unsigned files, and Nearby
track transfer retain the level. Untrusted shared terrain rejects unsupported
or malformed levels instead of silently lowering them.

Unsigned files with level-2 terrain use export format 5 and signed files use
format 6, including when they also contain jump ramps. Older releases reject
these new envelopes rather than opening a flattened course. Existing signed
and unsigned formats 1–4 are unchanged. Downgrading an installed app and
opening its local storage is not protected by the export format version.

## Bridge boundary

Overpasses remain road structures, not terrain levels: their existing profile
is measured relative to the local terrain. An overpass placed on a level-2
plateau therefore sits above that plateau. A level deck joining two level-2
land masses across a lower valley needs a later bridge-height and support
design; this change does not add it.

Verify editor and race appearance and frame pacing on physical Android devices
before release. Rollback of this feature must preserve or export level-2 tracks
first, because older local-storage readers do not understand their height.

## Vehicle perspective cue

Vehicle body art grows continuously by 7.5% per elevation level (100%, 107.5%, 115% at ground, level 1 and level 2), with a 122.5% cap for a bridge over level 2. The existing visual base size, jump lift, pitch and suspension deformation remain in place; airborne clearance is excluded from the support-height multiplier to avoid double counting lift. Bitmap and vector art, attached lights, boost flames, toppers and covered outlines use the same presentation scale. Ghosts and Nearby peers use their recorded absolute height. Shadows, camera, road geometry, vehicle collisions and simulation are unchanged. No additional texture allocation is introduced. Validate perceived scale on Android before release.

## Fixed-sun shadow depth (phase 2)

Road strips receive a bounded, biased heightfield occlusion sample along the
existing sun vector; it is retained with the immutable road ribbon and baked
into the existing road tiles or emitted in the existing vector pass. The
road tint is based on actual terrain heights, not the projected nominal hill
silhouette. Sampling is longitudinally coarse (one midpoint per strip, up
to 12 height lookups) and skips flat maps and the highest plateau. The
approximation is not a full shadow map: bridge decks, buildings and cross-road
shadow edges are not ray traced. Existing ground shadow shapes remain baked
or cached; increase their daytime contrast and reduce night exposure.
Trees cast longer daytime shadows, while night shadows remain closer to the
canopy. Airborne daytime cars use the terrain receiver projection when not
supported by a bridge. Grounded cars use a short, subdued daytime sun
projection and a local contact ellipse; night retains its single ambient
shadow. Contact uses the physical grounded state and the same bridge draw
layer as the projected shadow, so supported cars do not appear airborne. No new textures, moving sun, physics or data
changes. Verify visual continuity, editor drag latency, and Android frame
pacing in day/night before release; revert this slice if needed.

## Height cues and Ridge Run

Bitmap hills combine the sampled height within each slope with the height
of its terrace. A warm daytime lift or a cooler nighttime lift increases
from ground to summit. Road ribbons reuse the same midpoint height used
for terrain shadows. The shoulder bevel fades out on flat pavement and is
omitted on jumps and bridge spans. Lighting is fixed in world space in both
driving directions.

The upper terrace casts onto the lower one. The ground projection also
shades water, and a short contact shadow darkens the foot of each rise.
Grass and Desert use world-aligned rock and shoreline variation. The
rendering uses the existing terrain masks, road boundaries and texture
sheets. It adds no simulation state or per-frame terrain sampling.

The circuit in `tests/fixtures/ridgeRun.ts` crosses water and a second road,
then climbs from 0 to 24 to 48 units and returns through 24 to 0. Drive the
straight in both directions. Check that the car remains grounded, the summit
is brighter than the first terrace, and the shadow stays on the same world
side when driving in reverse. Check both daylight and night at driving zoom.

Run the focused checks with
`npx vitest run tests/domain/terrainLevelIntegration.test.ts tests/phaser/roadGradeTreatment.test.ts tests/phaser/hillMaterialField.test.ts tests/phaser/roadShoulder.test.ts`.

## Hilltop jumps and editor validation

A jump whose final slope would be flat or downhill keeps the highest terrain
base reached so far in travel order, plus the existing one-level ramp rise.
This supports a jump off a two-level hill without lowering the hill, moving
the takeoff, or raising the landing. Previously valid upward ramps retain
their lane-specific slope. Bridges still add their own height above local
terrain. The course format is unchanged. Use the new physics digest for
new races and keep active Cups on their pinned verifier. Rollback restores
the previous validation rule, so affected courses may be unplayable there.

The editor checks the current draft after edits, including undo and redo.
Red markers locate problems. Show centers the selected issue and Next cycles
through blockers. Global issues such as missing checkpoints have no invented
map location. The editor reuses the compiled path and caches results for
the current draft. Camera movement does not update the track or history.
