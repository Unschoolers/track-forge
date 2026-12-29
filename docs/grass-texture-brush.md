# Grass texture brush

Open Tools → Textures on a Grass track. Pick Dry grass, Soil, Gravel or Erase,
choose S through XL and adjust opacity. Tap to dab or drag to paint. A second
finger cancels uncommitted paint and starts camera navigation. Release commits
one undo step. The entire context dock, including its padding, owns pointer
input rather than letting taps pass through to the canvas. The native opacity
slider updates its label while dragging and commits the brush setting on release.
The eraser only affects paint. Expand moves paint with the
course and rejects the entire edit if the result would exceed the limits.

The brush affects exposed ground. Roads, water and raised terrain cover it.
Changing environments hides Grass paint and switching back reveals it.
Snow covers the layer. Day, night and wet races use the same authored mask.
Surface grip, hazards, elevation, AI, checkpoints and timing stay unchanged.

Meadow adds small cream and blue wildflowers to the straw in Dry grass, fine
clods and fallen leaves to Soil, and angular stone chips to Gravel. The
material phase, color and detail positions follow world coordinates across
tile boundaries, including negative coordinates. The renderer bakes these
details before applying the existing mask. No new material IDs are stored.

## Extension contracts

- The wire format lives in `src/domain/track/texturePaint.ts`. Optional
  `Track.texturePaint` stores at most 128 unique signed 256-unit tiles. Each
  `{ x, y, data }` holds 32 × 32 row-major samples, eight world units each.
  A sample indexes the declared alphabet. The low four bits hold coverage.
  Upper bits select Dry grass (0), Soil (1) or Gravel (2). A is empty.
  Erase (3) is an input operation only. Keep IDs and alphabet stable.
- `TextureStroke` sweeps between samples, interpolates a feathered edge and
  retains maximum coverage per gesture. One material per sample bounds
  storage. Partial overpainting uses deterministic world-coordinate dithering.
  Immutable snapshots share unchanged tiles. Do not store pointer history.
- Extend the [typed material catalog and its artwork](environment-authoring.md)
  together. Meadow, Cityscape and Desert each map IDs 0–2 to their own palette.
  A larger palette requires an encoding review before assigning more IDs.
- `decodeTexturePaint` discards malformed or duplicate chunks, empty chunks
  and over-budget layers. No migration or version bump is required. Old
  readers can drop paint when resaving. Keep an exported copy before rollback.
  Existing transfer and private sync payload limits still apply.
- Authoring, local storage, signed imports, challenge replies and Nearby
  restore appearance outside the core decoder. Saving cosmetic edits keeps
  the race revision and creator ghost. Frozen Cup publication retains its
  existing field list. Compare generated race-verifier bytes to the base
  with the same dependencies after any codec or domain import change.

## Presentation and verification

Each brush uses a 1024 × 1024 seamless color tile and a 512 × 512 tangent
normal. The shared daytime material uses Meadow’s default sunlight once on
first use. Night shades the diffuse separately. The mask filter samples two
rows or columns from each adjoining chunk and handles negative coordinates.
A separable 3 × 3 binomial filter smooths the dither in three packed byte
lanes. Each filtered lane peaks at 15 × 16 = 240. Revisit this bound and
lane count before adding materials. Two scales of deterministic variation
(64 and 16 world units) break up transitions. Constant blocks skip the warp.
The 64 × 64 mask shares a one-sample gutter with its neighbors. Coverage
fades to zero at missing edges. Cumulative rounding preserves opacity.

The first material goes straight onto the cleared tile. Later contributions
use a shared scratch layer and additive premultiplied blending. Limit each
draw to the nonempty alpha bounds plus a bilinear sampling margin. The full
tile still controls UVs at every resolution.

The editor keeps editable, clamped textures. Only changed masks and affected
neighbors refresh within a size tier. The flyover uses a smaller Canvas
cache. Races build immutable atlas pages during setup and finish any pending
pages before the countdown. All immutable race pages use static textures
so the engine does not read back or retain a second RGBA pixel array. Each 256-unit decoration cell includes the
overlapping parts of its eight neighbors, in painter order. Paint is composited
over that cell in one scratch canvas by drawing decoration behind the paint.
The race reuses the ground sprite pool. The sunlit HD base stays separate
and shares the painted cell's visibility test. Unchanged camera windows
reuse their tile list. Camera movement can rebind frames and cull sprites.
It must never create a paint sprite, filter a mask or upload a new paint page.
An unpainted race uses its existing shared ground sheet. Changing masks,
quality, lighting or weather invalidates the applicable preparation job.

| Layer | Maximum tile side | Raw RGBA budget |
| --- | ---: | ---: |
| Editor | 510 px | 48 MiB |
| Flyover | 382 px | 16 MiB |
| Medium and High race | 680 px | 48 MiB |
| Low race | 382 px | 24 MiB |
| Shared decoration variants in painted races | 256 px | 10 MiB |

The race planner accounts for gutters and trims the columns of partial
pages. At 24 HD painted tiles, the paint takes 42.58 MiB and the eight
decoration variants take 2.03 MiB (1032 × 516 px).
Resolution adapts to the authored tile count. These caps apply to individual
layers. Source artwork, the HD base, scratch canvases, backing copies and
driver memory are additional. The three diffuse and three normal files load
with environment art. Revisit that startup policy before adding more themes.

Regenerate only the Grass material pairs with
`node scripts/generate-grass-art.mjs` using Playwright Chromium and Pillow.
Validate the three maps with
`python scripts/validate-normal-maps.py --grass-paint --output /tmp/grass-maps`.
See [world normal-map coverage](normal-map-coverage.md) for the per-asset
contract and the offline prop, terrain and weather lighting process.

Run `node qa/perf/texture-brush.mjs` for host CPU and serialized sizes.
It samples 50 strokes of 96 events per radius after five warmups. Gzip is a
size comparison only. The ordinary track JSON contains the uncompressed layer.
Use the built-in race profiler on matched clean and painted copies. Compare
frame intervals, CPU, startup and memory separately. Review mobile layouts
and cross-tile edges in game, including negative coordinates and rotated
cameras. Validate the 8.33 ms target on a Galaxy S25 at Medium before claiming
120 FPS. The focused input, persistence, expansion, render, UI and API contract
tests cover the independent boundaries above.

### Cityscape textures

Cityscape reuses the cosmetic brush and painted-ground compositing path with
three separate material IDs: cracked concrete, old stone with grass in the joints and patched asphalt with faded parking bays.
The old stone keeps the original brick-paving asset paths and material ID 1.
Parking stripes are baked into the ground artwork and have no gameplay effect.
Use `python scripts/generate-city-paint.py` for deterministic offline diffuse
and normal generation, then
`python scripts/validate-normal-maps.py --city-paint --output /tmp/city-maps`.
The city layer is stored in optional `cityscapeAppearance` and the existing
Meadow layer remains intact on environment changes.

At mixed City joins, the column filter shifts the material proportions with a
world-coordinate seed. It preserves total coverage and uses the same signed
samples on both sides of a tile boundary. Slab moss and cracked paint are
part of the material images. Asphalt reflects by column and row independently
to preserve matching edges. Oil spots and occasional drains are drawn before
masking and night tinting, while preparing the tile. Race frames reuse the
existing atlas. Check a wide parking area and a three-way join at race zoom.

### Desert textures

The Desert dock shows **Red rock**, **Oasis** and **Terrazzo**. Their full names are Red sandstone, Oasis grass and Casino terrazzo. Use the first two to soften the transition from open sand into the canyon or a palm grove. Paint terrazzo between the Strip and its plazas. These swatches change the ground under the road and preserve the original street, dirt and ice surfaces. Each material has a 1024 px tile and a 512 px normal map.

The editor saves this paint only in `desertAppearance.texturePaint`. A track without Desert edits needs no conversion. See [Desert zones](meadow-zones.md#desert-zones) for placement, lighting and review.
