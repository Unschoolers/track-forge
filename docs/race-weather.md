# Race weather

Weather is an independent, optional presentation setting on RaceSetup, with clear as the default for legacy saves, cup and nearby races. Solo Race Setup exposes a compact icon button beside the existing lighting artwork in a 3:1 row. Both use the shared menu material; weather does not rebuild the lighting lens.

The domain registry in `src/domain/race/weather.ts` is the authority for supported weather IDs and visual properties (precipitation type/intensity, road wetness and lightning). Add future weather types there and implement any new precipitation presentation in the renderer; do not duplicate weather switches in the controller. Weather is not a Track field and is not part of shared-course identity or ghost timing. Last Race retains explicitly selected weather and rejects invalid IDs, while older records without the field remain valid.

## Storm presentation

High is the art-direction reference: two native Phaser particle layers at different speeds/depths (440 live drops maximum), a normal-map driven wet-road shader with ripple rings, eight nearby lamp and eight vehicle light inputs, reflected lightning, and a cool storm exposure. Medium uses one rain layer (160 maximum), a smaller road mask and six light inputs, with no animated ripple calculation. Low uses one smaller emitter (70 maximum) and a static damp road tint; Canvas uses the same documented non-shader fallback. Reduced motion disables falling particles, animated ripples and lightning. Rain uses camera-local logical pixels and advances even during countdown, but not while paused.

The wet-road shader is a single Phaser Shader quad over a bounded, scene-owned road mask generated from the canonical ribbon. The mask encodes local tangent direction and coverage; only grounded asphalt is wet. It samples the bundled environment road normal atlas (first, street cell) at world-anchored micro-detail scale and rotates the perturbation by the road tangent. This is a shared micro-normal material, not a pixel-identical reconstruction of the rotated diffuse variants. It does not duplicate the race atlas or sample the live framebuffer. Static lamps and actual moving vehicle light positions drive the specular contribution. Cloudy sky color is procedural. High and Medium now also sample a static, world-aligned reflection texture containing actual mirrored tree and scenery atlas artwork, including seasonal variants and authored scale/rotation, in day and night. The top-down projection mirrors across the nearest roadside and compresses perpendicular to the road; the road mask and irregular pool coverage clip it to wet asphalt. This is a stylized local environment mirror, not a physically exact full-scene or car-body reflection. High computes falling-rain ripple rings in the material shader, not CPU particles for each surface impact. The current bridge/jump surfaces and non-asphalt roads are excluded.

Clear creates no weather graphics or normal-map load. Mask texture sizes are limited to 2048 per axis (High), 1024 (Medium) and 512 (Low); one-time creation, no per-frame mask uploads. Reflection textures share the mask extent and are capped at 1024 (High, at most 4 MiB RGBA per copy) and 512 (Medium, at most 1 MiB per copy). A spatial road index is built once, nearby authored art is stamped once from existing atlases, and the shader adds one texture sample only on wet road fragments. No extra render pass, live framebuffer copy or texture uploads per frame; no reflection texture on clear/Low/Canvas or when there are neither nearby scenery nor eligible lamps. Existing lamp and vehicle light contributions are unchanged. Lamp selection is refreshed only on camera movement across a 128-unit cell. The fragment skips lights outside their bounded influence before evaluating specular math; High retains all 16 slots. Strong local reflections raise wet-layer opacity while unlit asphalt keeps its base texture visible. Normal textures are shared by environment and retained for the game lifetime (four small source atlases maximum); mask and scene-owned objects are explicitly destroyed. Rain particles are pooled. Particle size, speed, opacity and spawn coordinates use a seeded, layer-owned visual random stream rather than Phaser's global-random range operations. The emitter explicitly selects the CanvasTexture `__BASE` frame: Phaser 4.2.1 otherwise uses its random frame-selection path on an empty frame list, even though the texture has only one frame. Keep the native browser RNG regression at zero draws; report the first offending stack if a future Phaser version changes this behavior. Shader UVs are bottom-left; only the conversion to world coordinates flips Y, not the uploaded CanvasTexture sample. Lighting, ghost timing, scoring and physics remain unchanged.

## Verification and limitations

Run weather unit and component tests, typecheck, lint, build, complexity and UI material gates. Device checks: City Harbor day/night, Rally, Sandy Beach, camera rotation and dynamic zoom, restart, pause, return home, low/medium/high, reduced motion. Compare warm/first-run frame timing under equivalent storm and clear runs, especially native High on Galaxy S25. No verified FPS claim without device measurements. Actual shader compilation, appearance, mask resolution on very large tracks and particle orientation require WebGL/device smoke checks. Flyover parity, thunder/rain audio, physical grip, bridge wetness and full scene mirror reflections and vehicle silhouettes remain outside this slice. Reverting the PR removes the optional setting; existing track and ghost files are unaffected.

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

The existing asymmetric WebGL fixture also samples a deliberately green scenery texture during daylight, verifies it appears only at the correct world coordinate, and checks the road gap still clips it. Projection component tests cover both roadside directions, compression, distance, dirt and bridge exclusion. No new browser scenario or performance CI gate is added.

### Visible mirror pools

The original environment reflection only stamped authored sprites and blended them gently with the asphalt. Sparse tracks could look unchanged. The same static texture now includes actual roadside lamp-pole/fixture projections in day and night, using canonical lamp positions, and the shader uses irregular world-space basins with more distinct edges and stronger sky/object contrast. The pole mirror is separate from the existing light halo. Flat ground texture details are not upright objects and are not reflected as trees. No additional render pass or per-frame upload; Low and Canvas remain damp-tint only. Appearance and GPU cost still require a physical device check.

### Wheel spray and softer mirrors

Environment silhouettes use 60% of the previous maximum reflection weight, softer sky blending and stronger normal distortion; the existing lamp/vehicle light terms are unchanged. High and Medium use one native Phaser world-space ParticleEmitter with 112/48 live droplets respectively, an entry burst per wet wheel and speed/coverage-scaled lateral trails. The CPU wheel contact and GLSL share the same basin constants, with contact restricted to local canonical street quads and grounded, non-structure, moving cars. No extra simulation RNG calls or changes to vehicle physics, ghost timing or terrain recovery. Low/Canvas/reduced-motion omit the extra puddle spray; the existing water recovery particles remain available. Pause freezes the spray, scene teardown releases the pool, and the texture is cached once. Actual Android appearance and GPU timing remain to be measured.

The focused spray component test asserts fixed-frame pooling, lateral motion, entry/re-entry bursts, pause, dry/off-surface rejection, and quality limits. The existing small Phaser browser fixture now instruments rain and wheel spray together for zero global RNG draws; no additional Playwright journey.

## Snowstorm and shared surface materials

Clear, Thunderstorm and Snowstorm share the weather registry and a native pooled precipitation renderer. Snow uses soft flakes, a slower fall and a seeded lateral wind/gust at emission; High has at most 1120 live flakes, Medium 440 and Low 170 (twice the previous emission rates and caps; flake size and motion are unchanged). Reduced motion disables falling particles. A cold haze is independent of lighting. Snow uses the same deterministic surface material contract as the wet finish: `applyMaterial(context, material, area, options)` applies a finish to clipped artwork, not to the domain object. Roads reuse canonical grounded ribbon geometry and a bounded static mask (1024/768/512 by quality), with irregular snow deposits and no shader or per-frame uploads. Trees and authored props share weathered atlas variants, with transparent silhouettes preserved and day/night variants cached once; rain receives a subtle wet glaze, not dynamic object reflections. Existing clear textures and rain road shaders are retained. Weather changes presentation only; grip, AI, records and track files are unchanged. Snow on raised structures, ground accumulation outside the road, and dynamic accumulation are out of scope. Run the existing matched benchmark with `TRACKFORGE_RACE_PERF_WEATHER=all` or `snowstorm`. Visual and Android performance verification are required before release.

### Vehicle weather behavior

Each weather profile declares `vehicleBehavior.wheelContact`: none, water or snow. This is a presentation contract, not a grip or AI rule. Both water and snow share the wheel-contact policy, entry tracking, seeded emission, pause clock and pooled world-space emitter. Snow reads the clipped road alpha mask once at creation, retains a compact alpha-only CPU view (at most 1 MiB High, 576 KiB Medium), and samples it at each wheel. Road geometry remains authoritative for grounded contact; airborne, elevated and finished vehicles do not emit. Snow creates a larger entry burst and slower, expanding powder trails with lateral drift amplification and wind. The cloud artwork is reused from the existing race particle cache. High/Medium cap the separate weather pool at 144/64 particles; Low, Canvas and reduced motion omit the additional contact effects. Rain's existing budget and appearance are unchanged. No per-frame pixel reads or texture uploads, gameplay RNG draws or changes to physics/score/track data. Actual GPU fill rate and visual density remain to be verified with the existing benchmark.

### Scenery snow variation

Snow-only rotation, local offset (up to 13% of the sprite cell per axis), and opacity (64–100%) are baked into four procedural slots of each existing weathered atlas. The same source artwork and clipped snow material are reused; no new authored assets, per-object textures or additional draw layers. A stable world-position/kind hash selects the frame for both tree GPU batches and cached prop windows, preserving object silhouettes, authored transforms and shadow alignment. Clear and wet atlases are unchanged. Snow atlas backing memory grows fourfold (up to 6 MiB per day/night environment atlas, 4 MiB for the shared trees, before CPU/GPU duplication); Android memory and actual visual appearance still require verification. No per-frame texture uploads or simulation RNG draws.

### Authored snow deposits

Snowstorm preloads a shared four-shape snow atlas and stamps it into the existing clipped road mask and scenery atlas variants. Placement remains seeded and baked once; no per-frame texture uploads or gameplay changes are introduced. The original artwork includes bright blue edge artifacts, so its appearance needs visual review on device.

Ground snow uses the existing bounded visible-ground tile pool, with one cached transparent 256px tile per ground variant and lighting condition. Road deposits are larger and denser. Ground deposits render below terrain, road and scenery; this is static visual coverage and does not change grip. The ground layer adds one sprite per visible ground tile and cached textures; Android frame pacing and tile-edge appearance require device validation.


### Restore accumulation coverage

Authored image stamps are detail, not the sole snow coverage. Restore the pre-atlas feathered procedural base on the same clipped road and prop materials, with broader prop coverage. Ground tiles additionally bake four seeded, broad snow banks whose feathered support stays within each tile. All base deposits are drawn before the authored detail, into existing cached canvases; no new textures, sprites, render passes or per-frame drawing. Prop silhouettes remain source-atop clipped and road coverage still drives visual wheel powder. Clear, rain, physics and AI are unchanged. The existing native canvas fixture must check visible snow even with transparent detail artwork, plus broad ground coverage. Device appearance and performance remain to be measured.

### Snowstorm readability and tile continuity

Ground snow uses a continuous 80% opaque neutral snow undercoat across the existing cached tile. All relief comes from the authored atlas: four broad stamps plus smaller irregular deposits at full material opacity, with no procedural radial gradients on the ground. The complete rotated stamp footprint is constrained to the tile interior rather than clipping edge stamps or shrinking them to insignificance, leaving all variant edges identical. Road accumulation remains clipped to grounded road geometry; the authored texture is the primary detail, with a faint procedural undercoat for contact coverage. Falling flakes are smaller, less opaque and emitted less frequently; the cold haze is reduced. Wheel snow powder renders below lower vehicles (above the road), with smaller, shorter-lived, less opaque clouds. Rain behavior, cache dimensions, pool caps, physics and deterministic random streams are unchanged. The existing native weather fixture checks coverage, visible contribution from the original image and matching tile edges on every variant; component tests protect authored opacity, the absence of procedural ground circles, rotated detail bounds and powder depth/lifetime. Device appearance and matched FPS remain unverified until measured.

### Authored snow pile atlas

Snowstorm now uses `src/assets/weather/snow-piles.webp`: sixteen authored snow piles from the approved 4×4 sheet, repacked as a 512×512 alpha WebP with 128px padded cells. Faint background halos were removed during asset preparation. This replaces the previous four irregular deposit crops in the shared road, ground and scenery material path. Cells are selected deterministically with a tile seed offset, and square stamps preserve the artwork proportions instead of compressing mounds into streaks. The four broad ground placements are reduced in size, while the seam-safe bounds, uniform undercoat, cache limits and existing weather particles are retained. No per-frame drawing or extra textures. The native fixture uses the new asset, and the component test verifies all sixteen cell crops and preserved aspect ratio. Device appearance and CI are still to be verified.

### Snow contact and elevated terrain

Snow piles now have compact, southeast-facing contact shadows baked beneath the existing authored detail. The road shadow is drawn after the wheel-coverage alpha is captured; it cannot affect spray contact. Both hill levels use the same snow artwork before the existing gradient-derived slope shading and geometry masks, with stronger plateau coverage and partially exposed rock. The single bounded race atlas distinguishes snowy and clear terrain, including flyover preparation. Water, bridges, physics and AI are unchanged. The shared 512px snow artwork is decoded with environment assets at boot and reused by ground, road, hills and scenery. No new per-frame draw calls or GPU textures are introduced; extra bake cost and actual device appearance remain unmeasured. This is baked contact and directional relief, not a dynamic normal map.


### Full snow terrain replacement (supersedes ground deposits above)

Snowstorm replaces the environment ground, including both hill plateaus and slopes, with one opaque 1024 × 1024 WebP composed from four generated snowfield patterns. The edge-feathered repeat spans 512 world units; terrain tile sampling uses the same world phase, including negative coordinates. The batched overview renderer draws it directly at driving zoom and prefilters it at distant zoom rather than drawing the normal ground and an additional snow overlay. Day/night canvases are prepared at boot. The prior 512px transparent snow-piles atlas remains the road and scenery deposit material. Water and bridge structure retain their authored materials, and the canonical elevation masks and directional shading are preserved. No physics or saved-track changes. Snowstorm skips prewarming unused clear ground textures. Physical Android visual and frame-time validation remain outstanding.

### Falling snow density and persistent tire compression

Snowstorm doubles falling emission rates and pool caps at every quality (High 330 births/s and 1120 live cap, Medium 150/440, Low 70/170). Flake size, opacity, speed, reduced-motion behavior, rain and wheel spray are unchanged. All grounded local/AI race vehicles leave two compressed rear tire tracks on snowy off-road terrain or sufficiently covered road; airborne, structure, water and recovery discontinuities break trails. Braking deepens them and slip widens them. A world-space 256-unit chunk cache holds at most 48 canvases (256px High, 128px Medium/Low), with at most four dirty uploads per 1/15-second flush; snowfall progressively erases marks and inactive chunks expire at 48 seconds. No new gameplay state, physics, or network protocol. Physical device FPS and appearance are unverified.

### Snow rendering P0 optimization

Keep the doubled snowfall profiles and appearance. Snow enters at the incoming top/left viewport boundaries with flow weighted by wind and the prior overscan density; flakes that pass the right or bottom margin return to the native pool immediately. Rain emission is unchanged. WebGL tire tracks use Phaser 4.2.1 DynamicTexture command buffers and a shared antialiased capsule brush instead of repainting/uploading a full canvas for each dirty chunk. The same width, color, strength, fade cadence, chunk size and quality resolutions remain; the capsule replaces the Canvas stroke shape. Canvas retains the original paint implementation. A texture-manager-owned pool of at most 48 framebuffer textures is reused across chunk eviction and race restarts to bound allocation churn and the known upstream Phaser 4.2.1 constructor leak (phaserjs/phaser#7379). A reused chunk is hidden until its clear and new strokes are rendered. The existing four-flush/15 Hz budget is unchanged. Actual snowfall density, framebuffer cost and sustained 120 Hz Android performance need a matched device capture; no FPS improvement is claimed without measurement.

### Phase 3 lighting and daytime storms

- Clear night uses four palettes for ground, asphalt, structures and lamps. A neutral radial atlas supplies two tinted sprites per lamp. Each visible car retains its occlusion-aware beam. The flyover shares the beam image.
- Daytime thunderstorms reuse the exposure rectangle for a directional sky gradient. The wet mask encodes surface type alongside the road tangent. Damp verges respect shoreline holes. Dirt and ice take a simpler shading path. Grounded asphalt retains the shared wheel-contact basin. Elevated deck sprites take a separate cool tint and reuse the dry atlas on restart.
- At Medium and High in daylight, up to 12 pooled water sprites draw small expanding rings in rain. The same visibility window selects clear-weather glints. Both sit below roads and freeze with race time. Low quality and reduced motion skip the effect.
- Daytime snow uses a shared snowfield with environment-specific berms, exposed slopes, rail frost and compressed tracks. Bare ice and water stay distinct. Grass and desert cliffs retain a frosted rock edge.
- Review clear night at the Ridge Run bridge and both daytime storms on the descent past the pond. Match vehicle poses before comparing clips. Check the 128 MiB race atlas budget and existing precipitation limits. On Galaxy S25 Medium, measure 8.33 ms frame pacing separately for web, installed PWA and native Android. Browser captures alone cannot certify phone performance.

#### Storm and night review

- During daytime storms the street lamps light the road. Warm pools face across the lane and share the night sprite atlas. Clear daylight keeps the unlit fixtures. Check beam overlap at the bridge with four cars.
- Daytime snow bakes fractured ice inside the existing water clip and leaves deep water open. The shore uses the same padded distance field across tile boundaries. Ice at the waterline is decorative and water remains a hazard. Packed snow and two scuffed wheel paths share the road mask. Moving tire grooves sit under the center paint. Medium and High add three windblown wisps from one 256 × 64 texture, skipped with reduced motion.
- Compare daylight rain at the pond and on the descent. Reflections use the existing normal samples. Check the red car during a puddle crossing and the blue car against dark asphalt. Use the same vehicle position and elevation in both captures.

### Phase 4 night storms

- Night thunderstorms use wind-driven tapered rain and a wet-road shader compiled for the selected lighting. The environment sets the sky reflection and lamp tint. Wet reflections follow the road tangent, and wheel spray remains below cars. Medium uses six light slots, High uses sixteen. Pooled water ripples also run in night rain on WebGL above Low with motion enabled.
- Night snow bakes the existing snow artwork into the road mask. The paths expose darker asphalt. Grooves stop over water and ice. Terrain baking retains hill texture, frosted cliff silhouettes and a cold fractured shelf clipped inside the water. The existing three wisps cross the camera above Low on WebGL with motion enabled.
- Clear night and daytime use their previous palettes. Both storm types share the existing lamp atlas and directional pool geometry. Headlight exposure changes with the storm and preserves the existing occlusion geometry.
- Compare all four environments on the same Ridge Run descent at Medium. Check the car silhouettes, dashed line, shoreline, lit tire paths and lamp overlap. Browser captures are for visual inspection. Measure 8.33 ms frame pacing separately on a physical Galaxy S25.

### Shorelines, wet ground and lamps

Rain selects a prewarmed wet sheet in the existing ground cache. Each environment
has its own puddle shape and reflection palette. Wet hilltops and exposed slopes
are baked into the race atlas. The lamp pool lights the road and verge below cars
with a separate bulb above the post. Check the bridge deck and lower road separately.
Grass and desert banks use scattered stone, while Cityscape uses a jointed quay
and Kids’ Room uses a molded rim. These details follow the visual water boundary
and leave the hazard triangles intact.
