# Normal-map lighting: Phase 1

## First slice: source artwork

Generate candidate tangent-space normal maps for all four environments, all
three road surfaces, polish materials (water, elevation, patch, bridge),
the shared scenery sheets and the five vehicle artwork sources (including
Vintage). The generator is developer-only; no pixel readback, normal
generation or new dependencies are introduced at game startup or during a
frame. The existing art, night palettes, tile caches and physics are unchanged.

```sh
python -m pip install Pillow
python -m unittest discover -s scripts -p 'test_normal_maps.py'
python scripts/generate-normal-maps.py
```

Outputs mirror source paths under `src/assets/normal-maps` as lossless RGB PNG.
The generator isolates atlas cells, wraps tileable samples, keeps transparent
gutters neutral and limits source resolution to 512px for ground, 256px for
road/polish cells, 128px for scenery and 384px for vehicles. This is a
candidate material-resolution budget, not a claim that Phaser can attach a
smaller normal texture to every existing diffuse frame without adaptation.
Do not commit unreviewed generated maps or introduce runtime downloads.

Luminance-derived normals approximate micro-relief only. Paint, markings,
existing baked shading and transparent silhouettes are not geometric height.
Review the output on every material; replace misleading maps with authored
height maps or neutral normals. Hills and ramps require normals from the
authoritative elevation geometry, not luminance. Water is a static candidate
in this phase, not a reflection simulation.

## Runtime integration contract (next slice)

- Use one material path across Meadow (domain ID grass), Desert, City Port
  (cityscape) and Kids' Room. No per-environment lighting branches.
- Keep base color and surface normals independent of sun direction. Never
  add the sun angle to a terrain texture cache key.
- Verify Phaser 4.2 normal texture UV/frame alignment and coordinate
  conventions before attaching maps. Road variant mirrors and ribbon
  rotations must transform normals, not merely copy RGB pixels.
- Preserve the existing atlas/prewarm/upload scheduler and layer ordering.
  Compare bounded normal-map pages or a shared material sampling shader;
  avoid a normal texture per world tile if possible. Account for actual
  RGBA upload bytes even when the source PNG is RGB.
- Start with a single fixed angled light shared with the existing
  world-space shadow direction. Do not attach a separate light or filter
  to each sprite. Phase 2 owns the animated sun; advanced cast shadows
  are deferred.
- Reuse the lighting policy for editor, race and preview, including a
  bounded equivalent for the Canvas preview. Preserve existing night
  headlight appearance. Never remove color texture detail merely because
  the editor is zoomed out.
- Make lighting a reversible presentation-only setting until the visual
  and device benchmarks pass. Keep simulation, scoring, AI, imported
  tracks, checkpoint geometry and saved formats unchanged.

## Verification gates before release

Use the current `race-performance.md` protocol and record a matching main
baseline before enabling the renderer. Test City Harbor, Sandy Beach, Rally 2,
Figure Eight and Kids' Room; cover editor maximum zoom-out and editing while
panning, as well as races, previews, night and scene restarts. Capture frame
interval p50/p95/p99, render submission, draw calls, texture bytes, upload
counts, startup and warm restart. Aim for 60 FPS on supported Android hardware;
do not claim a performance win without matched device captures. Prefer
component tests for frame mapping, normal orientation, cache invalidation,
resource cleanup and quality policy. Use a small visual smoke test for the
actual GPU path.

The first slice only provides the offline generator and its synthetic contract
tests. Generated asset review, geometry normals, Phaser binding and physical
device validation remain open; there is deliberately no runtime behavior
change yet. Rollback is removal of the offline tooling.

## Snow accumulation normals

The offline generator also produces `src/assets/normal-maps/weather/snow-piles.png`, a 512×512 RGB tangent-space map aligned cell-for-cell with the sixteen diffuse snow deposits. A bounded silhouette-distance height field shapes low rounded banks; painted luminance is deliberately ignored, transparent gutters are flat, and cells never bleed. The existing fixed-sun bake is reused for daytime snow, with eight local light directions for ground/hills/props and four lower-contrast directions for road deposits. The stamp rotation selects the inverse local direction before composition. A single lazily prepared CPU atlas cache (12 MiB of RGBA pixels, plus decoded source images) is warmed by the existing race-atlas preparation scheduler. The final snow is composited into existing material textures, with no new GPU normal textures, filters or draw calls during a frame. Night retains the established non-sun treatment. Authored prop world rotation still rotates its baked surface lighting; there is no new per-object dynamic normal-light path. Contact shadows and geometry-derived hill slope shading remain independent. No physical-device comparison has been measured yet.

### Independent asset pipeline

The offline Python generator runs in the separate `normal-map-generation.yml` workflow, not Frontend or release signing. It uses Python 3.12 with pinned binary dependency wheels. Changes limited to the named offline generator, validator, tests and their workflows do not require native compilation or publish a game release. Changes to committed runtime normal-map assets remain product changes and receive normal release verification. The general frontend verification checks remain intact.
