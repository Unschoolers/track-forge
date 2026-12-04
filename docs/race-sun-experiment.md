# Experimental fixed race sun

This is a deliberately small WebGL race-only experiment using the generated
normal maps. On the web, append `?raceSun=1` to the game URL, select Day and
Medium or High graphics quality, and start a race. Remove the parameter or
use `raceSun=0` for the unchanged baseline. Optional URL tuning:

- `sunAngle`: world-space degrees, 0 east, 90 south.
- `sunIntensity`: 0–4, default 1.3.
- `sunAmbient`: 0.1–1, default 0.50.
- `sunSelfShadow=1`: optional native self-shadowing for comparison, off by default.

The default sun uses neutral white light and aligns with the current projected shadows.
The reduced intensity and slightly higher ambient are intended to retain the
original diffuse artwork and avoid clipped highlights in the first visual capture.
The track editor remains unlit; native lit ground tiles may interrupt sprite
batching and must be measured before enabling the race experiment by default. The distant
Phaser light approximates a directional sun (not a mathematically uniform
directional shader). It does not follow the camera or rotate with the car.
Existing night lighting, low quality, Canvas renderer, editor and previews
are unchanged.

Ground base textures and car bodies (factory, paint and Vintage) participate.
Only the active environment ground map and shared car normals are loaded.
Lit copies are scoped to the race and removed at shutdown. No texture
generation or pixel readback is performed per frame. The existing diffuse
textures are retained for other scenes, so the lit copies cost extra GPU
memory; quantify this before making the experiment default. Roads, terrain
atlas, bridge and scenery normals are intentionally not attached in this
slice: their composited atlas UVs need a different mapping. Do not attach a
source material normal map to an arbitrary baked world tile.

Compare identical races with the experiment off/on and record frame interval
p95/p99, render submission and texture memory on Android as in
[race-performance.md](race-performance.md). Inspect lighting under rotating
and comfort cameras, same-track restarts, paint/skin variations and all four
environments. Inspect the generated normal maps at native scale and at race
zoom. The first Harbor Grid browser capture succeeded but was overexposed; repeat
with these tuned defaults. There are still no physical-device timings.
Keep disabled by default until these checks are satisfactory.

Rollback: omit the query parameter or revert the runtime PR. No physics,
AI, saved data or export changes.
