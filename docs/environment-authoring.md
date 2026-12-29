# Environment authoring

Start with a generated review course. It uses the production import, brushes,
track geometry and placement code. No private track, login or player save is
required. Run from the repository root with Node 26 and installed dependencies.

## Fast checks

| Goal | Command |
| --- | --- |
| Validate the catalogs, build a course and inspect counts without a browser | `node qa/visual/district-review.mjs --environment grass --recipe-only` |
| Inspect ground, roads, manual props, brush samples and zone art at game scale | `node qa/visual/atlas.mjs --environment cityscape` |
| See day and night in the editor and on the grid with a race sample | `node qa/visual/district-review.mjs --environment cityscape --measure` |
| Check a portrait layout and compare the unpainted course | `node qa/visual/district-review.mjs --environment grass --viewport 390x844 --compare-source` |

Use `grass` for Meadow. `cityscape`, `desert` and `kids-room` use their
existing environment IDs. Only Meadow and Cityscape currently support brush
layers. Other themes generate a source course with their registered props.
A request to compare painted and unpainted versions requires a brush layer.

The browser commands use Playwright Chromium. Set `CHROMIUM_PATH` for an
existing executable. Each run uses a fresh ignored directory under
`qa/results/`. Use `--out` to choose a new directory. Review `index.html` for
matched screenshots, `atlas.png` and `atlas.json` for artwork, and `review.json`
for coverage, course hashes and individual capture reports. The recipe-only
path omits the atlas, gallery and captures.

To adjust a swatch, edit the generated `recipe.json` and replay it on the
same source. The unedited recipe reproduces the identical painted export.

```sh
node qa/visual/district-review.mjs --environment cityscape --recipe-only --out qa/results/base
node qa/visual/district-review.mjs --track qa/results/base/source.trackforge --recipe qa/results/base/recipe.json --compare-source --out qa/results/replay
```

## Where changes belong

| Responsibility | Source |
| --- | --- |
| Environment ID, placeable kinds, allowed zone kinds and stable brush IDs | `src/domain/track/{trackEnvironmentId,trackEnvironment,sceneryZones,texturePaint}.ts` |
| Active and hidden layers, including legacy root fields | `src/domain/track/environmentAppearance.ts` |
| Base palette, scenery and ground art | `src/presentation/environments/index.ts` and the environment it selects |
| Diffuse and normal pairs, one per material ID | `src/presentation/environments/{meadow,cityscape}/paint.ts` |
| Brush labels, guidance, thumbnail and ordered rules for each zone | `src/presentation/environments/{meadow,cityscape}/zones.ts` |
| Shared rule types, footprint, rotation, surface policy and plan bounds | `src/presentation/environments/zones/{types,layouts,index}.ts` |
| Writable layer of a disposable review copy | `qa/visual/environmentContract.ts` |
| Example strokes and required features, atlas specimens | `qa/visual/zoneExamples.ts` and `qa/visual/atlasCatalog.ts` |

1. Keep wire IDs stable. Meadow owns the root appearance fields. Cityscape
   owns `cityscapeAppearance`. Switching themes must preserve inactive layers
   and undo. Review any new saved field separately before enabling it.
2. Pair every enabled material with its own diffuse and normal source. Use the
   shared loader in `grassPaintMaterials.ts`. Mark unsupported palettes and
   zone catalogs explicitly. Never borrow another theme's material by number.
3. Define each brush in the owning theme. The two `spectators` entries share
   crowd placement. Cityscape also places festival stalls. Keep rule order
   stable because the index participates in the seed. A habitat selector
   returns an ordered subset of its declared rules. Include every possible
   rule so the planner can size its window once, including neighboring cells.
4. Reuse placement, baking, culling, lighting and motion. Classify any new
   feature in the shared layout and artwork policies. Keep generated items
   out of saves. Check the editor, flyover and race before shipping.
5. Add a reproducible stroke where its feature can survive the road, water
   and manual obstacle checks. The example must place its own thumbnail
   feature. Add secondary expectations for features such as reeds, a marina
   or a festival stall. Add world-scale atlas specimens for the new art.

## Regression checks

```sh
node --test qa/visual/atlas.test.mjs qa/visual/district-review.test.mjs qa/visual/environment-course.test.mjs
npx vitest run environmentAuthoring paintMaterialIsolation zonePlacement zonePresentation editorZoneControls normalMapCoverage raceFlyoverRenderer
```

The course covers street, dirt, ice, two hill levels, water and each manual
prop kind. It checks the imported material lanes across a signed tile seam,
counts zone features and compares two overlapping placement windows to a full
plan. The atlas checks opaque tiles, cutout borders, distinct prop variants,
day/night differences and crowd loops. Inspect road alignment, transitions,
prop orientation and relative scale visually. A pixel hash cannot judge those.

Use the [scene comparison procedure](gameplay-qa.md#fast-art-and-scene-checks)
for matched performance comparisons. The WebGL sample separates uploads and
draws from CPU timing. Verify frame rate on device. See the [brush contract](grass-texture-brush.md)
and [zone contract](meadow-zones.md) for save limits and caching budgets.
