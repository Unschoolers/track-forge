# Normal-map lighting

See [coverage by material](normal-map-coverage.md) for runtime bindings and
intentional exceptions. The world set has 53 normal maps. Four ground maps,
four wet road maps and nine brush materials use runtime lighting. Four legacy
polish sheets are retained for tooling. The other 32 sheets use offline lighting.

Use `node qa/visual/paint-review.mjs` for the [combined paint and lighting review](environment-authoring.md#paint-and-lighting-in-one-review). It checks the environment subset in Chromium, including all Meadow, Cityscape and Desert sheets. The two weather maps are covered by the Python world check below.

## Rebuild and verify

Run with Python 3.10+, Pillow and NumPy in the art tool environment.

```sh
python -m unittest discover -s scripts -p 'test_normal_maps.py'
python -m unittest discover -s scripts -p 'test_world_lighting.py'
python scripts/generate-normal-maps.py --world
python scripts/bake-world-lighting.py
python scripts/validate-normal-maps.py --world --output /tmp/wheeligans-maps
npx vitest run tests/presentation/normalMapCoverage.test.ts
```

The generator keeps tangent-space RGB normals under `src/assets/normal-maps`.
It isolates cells and wraps only the repeating axes, including the long
axis of shoulder strips. Transparent gutters stay neutral. Micro-relief
comes from local detail with broad brightness gradients removed. Geometry
still owns hills and ramps. Water uses a periodic wave field.

Cityscape district maps keep their 192 × 192 source cells and bake at 96 × 96.
Old Town, Downtown and Docks use the previous city relief strength and process
each cell independently without wrapping. Park and festival detail sheets use
128 × 128 source cells and 64 × 64 normals with the same strength and wrapping.
The bake writes WebP derivatives and
a digest manifest under `src/assets/baked`. Always bake from the original artwork. Each cell uses
bounded curvature shading that can be mirrored and rotated with its sprite.
Water uses the fixed world sun. The scenery rim now runs offline and the
same relief feeds night tint, skylight illumination and weather. Districts
use static curvature lighting on overhead roofs. The night pass shades the
original pixels once and lights masked skylights. Old Town stone setts use a
wrapped normal and the existing along-road texture strip. The encoder verifies alpha exactly. The runtime imports
finished sheets in place of their originals. No separate prop normal sampler or per-frame
lighting pass is needed. Changing the light model requires a new bake.

## Vehicle map additions

Omit `--world` to check vehicles as well. The validator regenerates all
world maps and five vehicle maps. Monster Truck and Vintage retain their reviewed, authored
outputs. The validator pins decoded RGB digests and source dimensions for
these two maps. Review new silhouettes before updating the pins. Sleigh has
a separate 384 × 194 alpha-aware envelope from its 768 × 389 source.

The normal key is independent of key-painted source artwork and paint masks.
Preserve the source crop, dimensions, orientation and silhouette alpha when
migrating a stock body to magenta-key artwork. Otherwise the normal texture
must be re-reviewed against the new body footprint. A directional CPU preview
validates broad lighting and alpha, not GPU frame mapping. Phaser documents
equal diffuse/normal dimensions; the existing reduced maps use the same
full-frame footprint at reduced resolution. Keep the existing memory budget
and verify sampling and rotation with an actual GPU capture before changing
resolution or applying the same approach to atlases.

## Rendering and verification

- Keep the existing atlas order, variant selection, sun direction and layer
  ownership. If adding dynamic normals, transform tangent-space directions
  for rotated or mirrored frames and verify UV alignment.
- Stream editor road and terrain cells with edge clamping on the first WebGL
  upload. A repeated edge would project a sliver of road onto grass one tile
  away at fractional zoom. Keep the race atlas gutters.
- Check portrait and landscape at fractional zoom after the editor finishes
  streaming. Compare dry, wet, snow and city windows at night. Include
  scenery direction, camera rotation and scene restarts.
- Follow [race performance](race-performance.md) for matched measurements.
  Separate startup, frame interval, CPU work, draw calls, texture uploads
  and memory. Verify the 120 FPS target on Galaxy S25 at Medium.
