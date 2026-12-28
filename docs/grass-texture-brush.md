# Grass texture brush

Open Tools → Textures on a Grass track. Pick Dry grass, Soil, Gravel or Erase,
choose S through XL and adjust opacity. Tap to dab or drag to paint. A second
finger cancels uncommitted paint and starts camera navigation. Release commits
one undo step. The eraser only affects paint. Expand moves paint with the
course and rejects the entire edit if the result would exceed the limits.

The brush affects exposed ground. Roads, water and raised terrain cover it.
Changing environments hides Grass paint and switching back reveals it.
Snow covers the layer. Day, night and wet races use the same authored mask.
Surface grip, hazards, elevation, AI, checkpoints and timing stay unchanged.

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
- Extend the typed material catalog and its artwork together. The present
  three-material encoding is Grass-specific. A larger palette needs an explicit
  encoding review before assigning more IDs. No other environments are enabled.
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

The editor, race and flyover share the tile painter. It samples adjoining
edges and corners for filtering. Phaser repeats power-of-two texture edges,
so the tile uses 176 × 176 pixels to clamp sampling. A maximum layer has
15.125 MiB of raw RGBA pixels per full copy. Canvas backing, Phaser copies
and driver overhead are separate. Only dirty tiles and changed facing edges
rebake. An unpainted track allocates no paint renderer. Moving the camera
culls prepared sprites without repainting.

Run `node qa/perf/texture-brush.mjs` for host CPU and serialized sizes.
It samples 50 strokes of 96 events per radius after five warmups. Gzip is a
size comparison only. The ordinary track JSON contains the uncompressed layer.
Use the built-in race profiler on matched clean and painted copies. Compare
frame intervals, CPU, startup and memory separately. Review mobile layouts
and cross-tile edges in game, including negative coordinates and rotated
cameras. Validate the 8.33 ms target on a Galaxy S25 at Medium before claiming
120 FPS. The focused input, persistence, expansion, render, UI and API contract
tests cover the independent boundaries above.
