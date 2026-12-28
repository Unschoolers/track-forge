# World normal-map coverage

The frontend test reads the bundled image headers, checks normal-map coverage against the runtime artwork registry and verifies which map each supported lighting path selects. Run it with the same Vitest suite used by Frontend CI.

```sh
npx vitest run tests/presentation/normalMapCoverage.test.ts --maxWorkers=1 --reporter=verbose
```

| Artwork | Status | Current coverage |
| --- | --- | --- |
| Meadow, Desert, Cityscape and Kids’ Room ground | Runtime | The daytime Medium and High race base uses the corresponding 512 × 512 normal in the CPU sunlight bake. |
| Street, dirt and ice in each environment | Runtime | The WebGL wet-road shader uses the environment’s matching three-cell sheet on Medium and High. Dry roads use the diffuse path. |
| Meadow dry grass, soil and gravel brush | Runtime | The daytime material bake expands each 512 × 512 normal to its matching 1024 × 1024 material once. Editor, race and flyover share the material. Night uses its own palette. |
| Base scenery and seasonal tree canopies | Stale layout | The five old sheets use two or three columns. The current atlases use eight columns and cover 72 base prop variants and 16 seasonal tree frames. Regenerate against the registered cell order before attempting a renderer binding. |
| Directional scenery | Missing | House, shelter, tower, bin, toy and block sheets contain 72 directional frames. Each needs normals in the same view and variant order. Mirrored draws must also flip the correct normal component. |
| Current shared terrain materials | Missing | The water, slope, summit, bridge and patch sheets each have four environment cells. Meadow water uses a separate surface and needs its own map. |
| Meadow features and other world materials | Missing | Meadow’s sand and patch artwork, shared road shoulders, snow ground and snow deposits have no paired maps. |
| Legacy per-environment polish | File only | Four normal sheets match the old polish artwork. The runtime now uses the shared terrain sheets listed above. |
| Daylight masks and unused legacy art | Intentional exception | The daylight sheet controls exposure. The test records the retired terrain, material and snow files explicitly. |

Slope, ramp and bridge geometry already defines surface shape. Any new material map should supply small-scale relief and leave the geometric normal to the authored surface. Projected shadows, reflections, procedural weather and the daylight mask also have no standalone material map to pair.

New world images under `src/assets/environments` or `src/assets/weather`, and new normal maps for those directories, need an explicit coverage classification. New scenery props and directional frames must appear in the audit’s named inventory. Runtime entries must have readable, matching maps and the expected binding. Known missing and stale entries document existing gaps. Update the status and test when artwork or renderer wiring changes.

The audit checks files, layout and selected runtime inputs. A compatible header cannot prove silhouette alignment, correct normal direction, or good-looking relief. Review those with rendered captures after changing a map or its source artwork.
