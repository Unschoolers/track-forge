# Experimental fixed race sun

Daytime WebGL races on Medium or High graphics quality use the generated
normal maps automatically. Players need no flag or extra setting. Low quality,
night races, Canvas and the editor retain the original rendering.

For developer-only comparison, append `?qa&raceSun=0` to capture the original
renderer at the same quality. The following tuning parameters work only in
QA mode (`?qa`):

- `sunAngle`: world-space degrees, 0 east, 90 south.
- `sunIntensity`: 0–4, default 1.3.
- `sunAmbient`: 0.1–1, default 0.50.
- `sunSelfShadow=1`: optional native self-shadowing for comparison, off by default.

The default sun uses neutral white light and aligns with the current projected shadows.
The reduced intensity and slightly higher ambient are intended to retain the
original diffuse artwork and avoid clipped highlights in the first visual capture.
The track editor remains unlit. The first native per-ground-tile lighting path
failed the default-quality mobile and production race-start checks. Since the
sun is fixed, bake its ground contribution once per race texture; ordinary
ground images remain on the original batching path. Only car bodies use
native dynamic lighting. The ground bake is not a per-frame operation. The distant
Phaser light approximates a directional sun (not a mathematically uniform
directional shader). It does not follow the camera or rotate with the car.
Existing night lighting, low quality, Canvas renderer, editor and ordinary
menu/flyover previews are unchanged. Content Studio's isolated daytime WebGL
track preview uses this same body lighting for its bundled skins.

Ground base textures and stock/bundled car bodies (factory and equipped
paint/finish; including Vintage, Monster Truck and Santa's Sleigh) participate.
The shared artwork descriptor owns the normal-map identity and URL, separate
from livery, mask and equipped finish. RaceSun preloads those registered maps
and the active environment ground map. Each staged diffuse body texture has
at most one lit counterpart, reused across frames. Uploaded Studio bodies
have no authored normals yet: the loaded custom silhouette stays unlit,
rather than receiving a mismatched stock map. An actual stock fallback while
upload artwork loads still receives its own normal. Replay ghosts stay unlit
and pooled sprites restore lighting when reused for a body with a normal.
Lit copies are scoped to the race and removed at shutdown. One bounded CPU
bake of the shared 1024px diffuse ground texture happens at scene setup,
using its upsampled 512px normal map. No per-frame pixel readback or generation. The existing diffuse
textures are retained for other scenes, so the lit copies cost extra GPU
memory; quantify this during performance verification. Roads, terrain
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
Medium and High enable the feature by default; Low remains the performance fallback.

Rollback: use Low quality or revert the runtime PR. No physics,
AI, saved data or export changes.
