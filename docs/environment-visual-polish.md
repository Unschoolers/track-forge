# Terrain artwork

The terrain loader uses five local WebP sheets under
`src/assets/environments/terrain/`. Each sheet has a two-by-two grid.
Grass and Desert occupy the top row. Cityscape and Kids’ Room occupy the
bottom row. The loader validates each sheet before extracting any tiles.

| Sheet | Cell | Use |
| --- | --- | --- |
| water | 512 × 512 | Pond, oasis, harbor and toy pool |
| slopes | 512 × 512 | Mossy slate, sandstone, masonry and foam edges |
| summits | 512 × 512 | Meadow turf, sunlit rock, concrete and puzzle mats |
| bridges | 256 × 256 | Timber planks, sandstone blocks, steel plate and molded plastic |
| patches | 256 × 256 | Original ground decorations with transparent cutouts |

Each new water and hill cell comes from a separate region of about 627
pixels square. The offline packer trims the shared boundaries and blends
opposite edges before compression. A 512-pixel cell spans 256 world units,
so a higher resolution preserves the size of the waves, rocks and seams.
The race bake can use up to 510 pixels per world tile. Higher source
resolutions need a driving-zoom comparison before increasing the budget.

The patch sheet is a lossless repack of the original decorations. The old
per-environment polish sheets remain source inputs for the offline normal
map study. The game loads only the five new terrain sheets. Original
ground, road, daylight and shoulder assets are unchanged.

## Composition

Water and hill sources are shared between day and night. Night color is
applied during the tile bake. A slope mask reveals cliff detail along
steep edges while the plateau stays clear. The water mask preserves land
holes. Meadow uses a supplementary 1024 × 1024 periodic swatch composed
offline from the original water cell and an irregular emerald depth field.
Its repeat spans 512 world units at the existing texel density. Desert and Cityscape blend in a rotated second sample of the same water
cell when unfrozen. All samples use world coordinates so the waves meet at
tile boundaries. The water mask still follows the authored terrain. Light
streaks use the existing pool below the road.

Bridge rims extend 12 world units outward from the lane on the raised
deck. The road keeps its original surface and markings. Approach textures
stop at the lane edge to prevent bright lines between road quads.
The launch face follows the direction of the jump.

## Checks

The five compressed sheets total 1,235,396 bytes, up from 269,002 bytes.
The RGBA source canvases for twelve large cells occupy 12 MiB across
the four settings. The small bridge and patch cells use 4 MiB including
night copies. Meadow adds 3 MiB over its previous extracted water cell, shared between
day and night. These estimates exclude transient decode buffers and the
other environment assets. The 128 MiB race atlas cap is unchanged.

Compare both resolutions on the same camera pose. Check a water island,
a hill touching the shoreline, both terraces, a bridge and the reversed
jump. Verify startup, texture memory and sustained frame pacing on
physical Android. The presentation changes can be reverted without a
migration.

## Race composition and grounding

The normal camera now shares the comfort camera's 640-logical-pixel reference
short side on expansive viewports: a 1080p or 4K display scales the race view
instead of revealing increasingly empty terrain. Small phone framing, player
anchor, countdown behavior and physics remain unchanged. Bend framing uses
the normalized viewport before presentation zoom is applied.

Meadow's daylight backdrop uses the existing eight world-aligned cached ground
frames for muted, periodic diffuse vegetation variation; daytime raised
Meadow grass shares that field before the elevation glaze. City paving retains
its existing palette and shares the bake helper. Asphalt wear is part of the
existing road albedo strip before night tint (not new track objects or tire
physics). Each stock car supplies its own feathered contact/cast-shadow mask
instead of the generic rectangle. Shadow sprite count and depth are unchanged;
the four small masks occupy 144 KiB of RGBA texture storage. Custom skins retain
the existing stock-car shadow approximation. The same cached 64px cloud
texture now uses a continuous, feathered density field for dust and tire smoke.

Review using the local race preview's matched route-position captures; compare
mobile day and wet night, and HD/4K camera coverage. Browser software rendering
is a correctness diagnostic, not a Galaxy S25 frame-rate measurement.

## Race detail and motion

- Meadow places uneven groups of leaves and flowers into the existing eight
  padded ground images. They sit below the road and terrain. These plants
  have no colliders. The shore uses a sand texture under the shallows and
  clusters of stones and reeds along the bank.
- Harbor walls end at the water contour. A darker submerged band and a
  translucent film leave the wave pattern visible at the quay. Frozen water
  skips the extra wave sample, film and glints.
- Race checkpoint strips and studs use the road, approach or deck height
  directly below the timing gate. Vehicles pass above the strip. Both bridge feet and fractional
  gates on ramps use the clearance at both ends of the segment.
- Storm races use a lower beam opacity and shorter wet headlight reflections.
  The night road shader compresses overlapping highlights together. Both
  the clipped headlight mesh and the ordinary sprite get the same opacity.
  At night, a denser stripe under the wet overlay keeps circuit edges visible.

### Filtering and cost

Only static power-of-two ground, scenery, sign and lamp textures opt into
trilinear minification. The sampler is set once per uploaded texture and its
previous WebGL binding is restored. Phaser retains the filter for context
restoration. The packed road, terrain and bridge pages keep their filters and
128 MiB budget. A 1024 × 1024 ground image or 2048 × 512 scenery sheet adds
about 1.33 MiB of RGBA mip levels while resident. The two 256 × 256 textures
add about 85 KiB each in mip levels. The sign sheet itself uses 256 KiB
before filtering. The 2048 × 768 toy sheet keeps its original filtering.

Compare the same seeded grid at a fixed frame interval. Check the player
emblem when cars draw alongside, road visibility in headlight overlap,
shoreline seams, and tree and grass shimmer while rotating. Check frame
pacing, first-load latency and texture residency on physical Android.
