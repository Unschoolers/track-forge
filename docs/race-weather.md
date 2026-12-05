# Race weather v1

Weather is an independent, optional presentation setting on RaceSetup, with clear as the default for legacy saves, cup and nearby races. Solo Race Setup exposes a compact icon button beside the existing lighting artwork in a 3:1 row. Both use the shared menu material; weather does not rebuild the lighting lens.

The domain registry in `src/domain/race/weather.ts` is the authority for supported weather IDs and visual properties (precipitation type/intensity, road wetness and lightning). Add future weather types there and implement any new precipitation presentation in the renderer; do not duplicate weather switches in the controller. Weather is not a Track field and is not part of shared-course identity or ghost timing. Last Race retains explicitly selected weather and rejects invalid IDs, while older records without the field remain valid.

## Storm presentation

High is the art-direction reference: two native Phaser particle layers at different speeds/depths (440 live drops maximum), a normal-map driven wet-road shader with ripple rings, eight nearby lamp and eight vehicle light inputs, reflected lightning, and a cool storm exposure. Medium uses one rain layer (160 maximum), a smaller road mask and six light inputs, with no animated ripple calculation. Low uses one smaller emitter (70 maximum) and a static damp road tint; Canvas uses the same documented non-shader fallback. Reduced motion disables falling particles, animated ripples and lightning. Rain uses camera-local logical pixels and advances even during countdown, but not while paused.

The wet-road shader is a single Phaser Shader quad over a bounded, scene-owned road mask generated from the canonical ribbon. The mask encodes local tangent direction and coverage; only grounded asphalt is wet. It samples the bundled environment road normal atlas (first, street cell) at world-anchored micro-detail scale and rotates the perturbation by the road tangent. This is a shared micro-normal material, not a pixel-identical reconstruction of the rotated diffuse variants. It does not duplicate the race atlas or sample the live framebuffer. Static lamps and actual moving vehicle light positions drive the specular contribution. Cloudy sky color is procedural; this is not a mirror of the full scene or the car body. High computes falling-rain ripple rings in the material shader, not CPU particles for each surface impact. The current bridge/jump surfaces and non-asphalt roads are excluded.

Clear creates no weather graphics or normal-map load. Mask texture sizes are limited to 2048 per axis (High), 1024 (Medium) and 512 (Low); one-time creation, no per-frame mask uploads. Lamp selection is refreshed only on camera movement across a 128-unit cell. The fragment skips lights outside their bounded influence before evaluating specular math; High retains all 16 slots. Strong local reflections raise wet-layer opacity while unlit asphalt keeps its base texture visible. Normal textures are shared by environment and retained for the game lifetime (four small source atlases maximum); mask and scene-owned objects are explicitly destroyed. Rain particles are pooled. Particle size, speed, opacity and spawn coordinates use a seeded, layer-owned visual random stream rather than Phaser's global-random range operations. The emitter explicitly selects the CanvasTexture `__BASE` frame: Phaser 4.2.1 otherwise uses its random frame-selection path on an empty frame list, even though the texture has only one frame. Keep the native browser RNG regression at zero draws; report the first offending stack if a future Phaser version changes this behavior. Shader UVs are bottom-left; only the conversion to world coordinates flips Y, not the uploaded CanvasTexture sample. Lighting, ghost timing, scoring and physics remain unchanged.

## Verification and limitations

Run weather unit and component tests, typecheck, lint, build, complexity and UI material gates. Device checks: City Harbor day/night, Rally, Sandy Beach, camera rotation and dynamic zoom, restart, pause, return home, low/medium/high, reduced motion. Compare warm/first-run frame timing under equivalent storm and clear runs, especially native High on Galaxy S25. No verified FPS claim without device measurements. Actual shader compilation, appearance, mask resolution on very large tracks and particle orientation require WebGL/device smoke checks. Flyover parity, thunder/rain audio, physical grip, bridge wetness, snow and full scene mirror reflections remain outside this slice. Reverting the PR removes the optional setting; existing track and ghost files are unaffected.

### Review regression and matched performance capture

The real Phaser browser fixture in `qa/browser/race-weather.spec.mjs` uses a 200×200 asymmetric road mask and a red light at world y=40. It checks that the rendered highlight is near y=40, not y=160, that mask coverage is unchanged, and that synchronous native rain emission and updates consume zero global RNG draws. Unit tests cover the independently seeded visual stream and shader variants.

Use the existing opt-in race performance recorder for matched clear/storm comparisons without changing the physics or default CI budget:

```sh
TRACKFORGE_RACE_PERF_TRACK=/path/to/City-harbor.trackforge.json \
TRACKFORGE_RACE_PERF_LIGHTING=night \
TRACKFORGE_RACE_PERF_QUALITY=high \
TRACKFORGE_RACE_PERF_WEATHER=both \
npm run qa:mobile -- qa/browser/race-performance.spec.mjs
```

This produces first/warm reports for each weather using the same track, lighting, car, quality and run mode. Repeat three times per configuration. Compare frame interval p50/p95/p99, render submission and race-update time; do not interpret Chromium's render-submission time as measured GPU execution. Repeat the same experiment on the physical S25 with the existing Android race diagnostics (same refresh-rate setting, temperature and resolution). The reported City Harbor High mask is 1780×2048, approximately 13.9 MiB per RGBA copy; CPU backing and GPU residency are separate. No device measurements have been obtained by this change.

The browser storm smoke test deliberately uses device scale factor 1 while retaining High graphics quality, all High shader branches and the real race countdown/clock. It is a correctness check on software WebGL, not a simulated phone FPS target. The opt-in performance recorder retains the normal device emulation.
