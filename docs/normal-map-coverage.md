# World normal-map coverage

The frontend test reads the bundled image headers, checks normal-map coverage against the runtime artwork registry and verifies which map each supported lighting path selects. Run it with the same Vitest suite used by Frontend CI.

```sh
npx vitest run tests/presentation/normalMapCoverage.test.ts --maxWorkers=1 --reporter=verbose
```

| Artwork | Status | Current coverage |
| --- | --- | --- |
| Meadow, Desert, Cityscape and Kids’ Room ground | Runtime | The daytime Medium and High race base uses the corresponding 512 × 512 normal in the CPU sunlight bake. |
| Street, dirt and ice in each environment | Runtime | The WebGL wet-road shader uses the environment’s matching three-cell sheet on Medium and High. Dry roads use the diffuse path. |
| Meadow, Cityscape and Desert brushes | Runtime | The daytime material bake expands each 512 × 512 normal to its matching 1024 × 1024 material once. Editor, race and flyover share the material. Night uses its own palette. |
| Kids’ Room hardwood, knitted wool and quilt brush | Runtime | Seamless 512 × 512 diffuse tiles use 256 × 256 normals with the shared daytime material bake. Night shades the original diffuse. |
| Meadow zones | Shared bake and analytic relief | Trees, shrubs, wildflowers, logs and boulders reuse normal-lit atlas cells. The woodland sheet adds pine and birch crowns, rocky shelves and low ground cover. Reeds, lilies, stones and spectators use analytic slopes and the same world light. [Zone contracts](meadow-zones.md) cover both paths. |
| Cityscape zones | Shared bake and analytic relief | Three district sheets split Old Town (4 × 3 cells), Downtown (4 × 2) and Docks (4 × 3). Their 192 × 192 source cells bake to 96 × 96 normals with the existing city strength and cell isolation. Four broadleaf crowns use their own 256 × 256 cells with 128 × 128 normals over the shaded woodland branches. Park benches and festival props use separate four-cell sheets with 128 × 128 source cells and 64 × 64 normals. Shadows follow the world sun. The night stamp lights skylights. |
| Desert zones | Offline bake | The habitat (4 × 4), resort (4 × 2) and outpost (4 × 6) sheets have 256 × 256 diffuse cells with transparent gutters and 128 × 128 normals. A 256 × 256 wall sheet with a 128 × 128 normal supplies five facade materials. Outpost finishes use the painted portions of each cell. Casino lighting uses the roof geometry in the matching cell. |
| Kids’ Room zones | Offline bake | The 4 × 4 bedroom atlas and 4 × 1 paintable plush atlas use isolated 256 × 256 diffuse cells and 128 × 128 detail normals. |
| Base scenery and seasonal trees | Offline bake | Five sheets cover 72 prop variants and 16 seasonal tree frames. |
| Directional scenery | Offline bake | Kids’ Room turns its overhead sprites in world space. Four archived house, shelter, tower and bin sheets retain 44 atlas cells with paired offline normals. Relief is calculated separately inside each sprite cell. |
| Cityscape streets | Offline bake and brush materials | Old Town uses a wrapped stone swatch. Office and dock finishes reuse concrete and service asphalt. Wet road lighting still uses the authored surface. |
| Terrain | Offline bake | Water, slope, summit, bridge and patch sheets each have four environment cells. Meadow water has its own pair. |
| Meadow features, shoulders and snow | Offline bake | Sand, patches, road shoulders, snow ground and snow deposits each have a paired map. |
| Legacy per-environment polish | File only | Four normal sheets match the old polish artwork. The runtime now uses the shared terrain sheets listed above. |
| Daylight masks and unused legacy art | Intentional exception | The daylight sheet controls exposure. The test records the retired terrain, material and snow files explicitly. |

Slope, ramp and bridge geometry already defines surface shape. Any new material map should supply small-scale relief and leave the geometric normal to the authored surface. Projected shadows, reflections, procedural weather and the daylight mask also have no standalone material map to pair.

New world images under `src/assets/environments` or `src/assets/weather`, and new normal maps for those directories, need an explicit coverage classification. New scenery props and directional frames must appear in the audit’s named inventory. Runtime entries must have readable, matching maps and the expected binding. A missing map or stale layout on an active material fails the test. The SHA-256 manifest at `src/assets/baked/sources.json` binds every offline derivative to its exact source and normal. The tests also compare the URLs selected by the terrain registry and every scenery atlas to the expected baked files. Regenerate together after art changes using the [lighting workflow](normal-map-lighting.md).

Run `node qa/visual/paint-review.mjs` for the [combined environment art review](environment-authoring.md#paint-and-lighting-in-one-review). The mobile Chromium test checks the actual normal pixels against the source or procedural wave field in each cell. The offline report shows both light directions alongside the normal and color source. Weather and vehicles keep their own checks.

The Vitest audit checks files, layout and selected runtime inputs, including the five Cityscape, four Desert, two Kids’ Room and two Woodland zone sheets in the runtime atlas registries. Review silhouette alignment, normal directions and relief in rendered captures after changing a map or its source artwork.
