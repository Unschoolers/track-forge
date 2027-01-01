# Meadow scenery zones

**Textures** paint the ground. **Zones** add scenery over it. For example, in Desert, place an Oasis over sandstone or grass. Erasing the Oasis reveals the same ground underneath. Erasing the ground paint leaves the palms in place.

Open **Tools → Zones** on a Meadow track. Pick a swatch, a brush size and a density. Drag a stroke to paint. Shuffle picks a new seed for subsequent strokes, so repainting changes the arrangement. The footprint follows your finger. The editor bakes the artwork on release, with one undo step per stroke. A second finger cancels the stroke for camera navigation.

| Swatch | What appears | Where to paint |
| --- | --- | --- |
| Forest | Groves of birch, pine and flowering broadleaf trees with shrubs, logs and wildflowers | Dry land |
| Dark | Taller pine and broadleaf groups with cool shadows, birch fringes and less flowering undergrowth | Dry land |
| Rocks | Folded rock shelves with moss, boulders, scree and small stones | Dry land |
| Marsh | Reeds, lily pads, ripples and pink water lilies | Across an existing water edge |
| Pasture | Herds, hay rolls, timber gates and occasional cattle shelters with fenced yards and water troughs | Open grass, up to one or both sides of a road |
| Orchard | Staggered fruit trees, blossoms, windfalls, picking ladders and a flowering roadside hedge | Wide strokes on dry ground |
| Town | Cottages with kitchen gardens, a footpath and outdoor markets with shoppers around fountains | Use L or XL along a road or paint an inland village |
| Fans | Groups jumping and cheering in place, facing the nearest road or split arm | Beside roads |
| Erase | Reveals all painted cells and clears the ones under the brush | Any painted area |

Roads, water and hand-placed objects take priority. A stroke can be temporarily hidden by these constraints. The tint during a stroke and in Erase shows the stored footprint. Moving the road or editing terrain re-evaluates placement. Wetlands leave water depth, terrain and grip unchanged. Zone scenery has no collision or checkpoint behavior.

Forest, Dark and Rocky share a four-by-four woodland sheet. The first three rows hold four silhouettes each of conifers, birches and mossy rock shelves. A fourth row supplies fern beds, wildflowers, fallen birch and lupines. Forest and Dark Forest build overlapping crowns from these cells. Dark Forest adds ferns beneath the lowest boughs, cool shadows between the layers and occasional fireflies at night. Rocky shelves cast short shadows onto an offset ledge. Each lighting mode bakes its own stamps from the same sheet. All layers share the original placement, with no new collisions.

## Countryside scale and lighting

The road surface is 72 world units across. A stock car is about 32–43 units long. Cattle use a 27–34 unit stamp and fruit trees use a 56–68 unit stamp on staggered rows 64 units apart. Cottages and markets use 113–120 unit lots in both Cityscape rows, 142 and 264 units from the centerline. Front and rear addresses draw from separate groups of four roof shapes. Markets replace a house on the same lot. Away from roads, village lots use the 128-unit grid.

Paint a broad pasture at 40% density or higher for a 140–148 unit farmstead. Barn roofs are about 87–107 units across. Each farmstead has a grain silo, fenced paddock and gate. The planner tries painted land sites from the middle of each 224-unit address block outward, respecting the road, water and authored scenery. Cattle and hay keep the pasture's independent clump pattern, including on strips too narrow for a farmstead.

A painted roadside adds timber rails, a flowering hedge or a village path on that side. The road baker clips them to land and skips bridge transitions. Night artwork adds lanterns, strings of lights above market stalls, fireflies and a cooler forest canopy. Wetland reeds get their own banks of ferns and flowers. All three rural zones use independent artwork and the zone-only woodland and district sheets. Static details share the existing road and scenery caches. The three new IDs are `pasture`, `orchard` and `small-town`. Older editors can discard unrecognized cells or a whole compact layer on resave. Use an updated editor to keep all artwork.

Use **Terrain** for a mossy lower hillside and a pale summit with slate ledges. Use **Textures → Dry grass** for a light scatter of wildflowers. Elevation and texture paint remain separate from zone placement.

## Contracts

- Each environment has its own sparse grid of signed 32-unit cells. Each cell has integer `x`, `y`, `density` (1–100), `seed` (0–255) and a registered `kind`. Empty layers are omitted. Layers through 8,192 cells keep their original array format and bytes. Larger layers use `{ version: 1, rows: [[y, x, length, kind, density, seed], ...] }`. Each row covers consecutive cells of one style starting at `x`. Negative coordinates, gaps and style changes survive the round trip.
- This representation is shared by local saves, sync, exports, Nearby and Career. A signed original is always forwarded intact. Older clients can open the road but may ignore compact artwork. Use an updated editor when resaving large tracks. No migration rewrites existing saves.
- Import accepts legacy arrays, discards invalid entries and keeps the last duplicate. Before expanding a compact layer the decoder checks every run, including order, overlap, environment, coordinates and cumulative length. Malformed or oversized layers are ignored as a unit without losing the course. The allocation guard is 131,072 decoded cells per environment. At that guard only new cells are skipped. Repainting and erasing remain available. Expand is atomic.
- The existing 2,000,000-character track file limit still applies. When a large layer is involved, the editor measures the complete unsigned course on paint or Expand commit and rejects edits that would exceed the budget. Highly fragmented paint costs more than a continuous patch. Signatures, ghost data and Nearby transport retain their separate transfer checks.
- `ZoneStroke` samples a swept circle. During a drag it keeps changes in spatial buckets, queries the committed index and draws only the visible mask. Release builds a single sorted layer for one undo step. Unchanged cells are shared across history. Cosmetic edits preserve the race revision and creator challenge. The core race decoder ignores zones. Frozen Cup payloads and compact catalog previews retain their previous field sets.
- `prepareSceneryZones` is shared by the editor, race and flyover. It skips empty layers and environments without recipes. The placement plan uses the compiled path, terrain, manual obstacles, world coordinates and seed. Local spacing, road clearance, surface constraints and painter order are deterministic. Editor and flyover query sparse rows in their camera windows. Cardinal neighbors and two placement margins give each window the same result as full-track generation, including spectator growth and stamps that cross tile boundaries. A saved track contains no generated placements, cached artwork or animation state.
- Where different brushes touch, small plants, stones and toys can spill a short distance across their shared edge. Nearby trees and rock ledges taper in size. The planner tests each resulting footprint against roads, water and scenery before baking the existing tiles. Kids’ Room joins neighboring fabric panels with a shared seam. Outer fabric edges still receive binding.
- Spectator groups hold five or six fans. Resolve the original anchors first, then grow groups by up to 28% where clearance allows. Adjacent groups share free space. A failed terrain or object check retains the original footprint. Changing the art must preserve other scenery positions and keep the tape clear of the road.
- `createZoneStamp` shares the [world lighting policy](normal-map-coverage.md) across views. Editor and flyover hold a static pose. Races on Medium and High animate only visible spectators. Each spectator variant uses a four-frame loop, with a new pose every 180 ms on the race clock. Both feet rise together and land at the same spot. Anchors, facing and ground shadows stay fixed. Staggered poses keep nearby groups from moving in sync. Pausing stops motion. Low quality and reduced motion use static artwork.
- Static cutouts use cropped 256-unit tiles and a 22 MiB base RGBA budget including gutters. This excludes driver overhead, source canvases, the separate 10 MiB cutout cache and the shared animation atlas. The editor bakes the current window and reuses unchanged tiles. Test Drive drops editor textures before race allocation and restores them on return.
- Small races keep uniform resolution. A Desert course that would step straight from native to half resolution can use 7/8 or 3/4 resolution within the same budget to preserve lettering. For large layers, race preparation includes the main road, every split, the infield and a six-tile (1,536-unit) margin around the course bounds. Paint beyond that margin stays visible in the editor and flyover. Within three tiles of a route, textures start at half a texel per unit. Distant tiles start at one eighth. Both step down as needed to fit the pixel budget. Extremely dispersed paint spanning more than 8,192 tile addresses is restricted to the six-tile corridor along the routes. At most 8,192 static race textures are retained for extended layers, nearest first. This is a texture allocation bound, independent of the number of painted cells.
- Race preparation finishes before countdown. Driving reuses visible sprites and addresses baked tiles directly without new placement, canvas drawing or zone texture uploads.

## Adding another environment

Reuse the stroke, storage, placement constraints, renderer and controls. Register the environment in the availability policy once it has its own recipe, obstacle footprints and artwork. Keep Meadow-specific props and colors in the presentation layer. Put each brush's label, guidance, thumbnail and rules together in the [environment's zone catalog](environment-authoring.md). Classify each feature's lighting and motion, then exercise exports, editor, race, flyover and unsupported environments. Leave saved layers intact on an environment switch.

## Verification

Use the [art atlas and scene comparison](gameplay-qa.md#fast-art-and-scene-checks) to check artwork, scale, lighting, animation and placement before running a full race.

Run `npm run verify:standards -- origin/main` and `npx vitest run sceneryZone editorZone zoneTrackBudget zonePlacement zoneArt zonePresentation normalMapCoverage raceFlyoverRenderer`. Build the API on both revisions and compare the packaged race verifiers byte for byte. For visual QA, test a wet shoreline, a split road and overlapping forests in daylight and at night, then reopen a saved track. Compare matched unpainted and painted races with the same viewport, quality, weather, inputs and roster. Record start-to-countdown separately from CPU frame time, render submissions, texture uploads and actual frame intervals. Software WebGL measurements cannot establish mobile refresh rate.

Run `node qa/perf/scenery-zones.mjs` for median CPU times across seven warm drags of 100 samples, layer materialization on release and a lossless export check. Supply a fresh output directory to create matched Meadow and Cityscape tracks for the scene checker or a phone. For example, run these from the repository root.

```sh
node qa/perf/scenery-zones.mjs qa/results/zone-fixtures
node qa/scene-check/run.mjs --track qa/results/zone-fixtures/grass-131072.trackforge --measure
```

Capture the built-in painted Lakeside course before and after a renderer change. Capture a private near-capacity export using `--track /path/to/track.trackforge`. On a baseline with the original cap, an over-budget export omits zones. Use an export both builds support for visual parity, then measure the larger candidate separately. Start with the same 844×390 Medium scenario, then repeat at 390×844 at night. `--measure` records startup, CPU work, and a separate steady-state WebGL sample.

```sh
node qa/visual/compare.mjs --base origin/main --measure
node qa/visual/compare.mjs --base origin/main --track /path/to/track.trackforge --night --viewport 390x844 --measure
```

For 120 Hz, record cold and warm starts and sustained driving across painted areas on a Galaxy S25 at Medium. Compare p95/p99 frame intervals and missed presentations using the Android frame timeline described in [race performance](race-performance.md#measuring-120-hz-consistency).

### Cityscape districts and zone editing

Cityscape uses the same deterministic painted cells and renderer, with Old
Town, Downtown, Industrial/Harbor, Urban Park and Race Festival recipes.

| Swatch | What appears |
| --- | --- |
| Old Town | 12 residential designs, including twin turrets, a bay window, attached houses and a laundry terrace |
| Downtown | 8 commercial designs, including an atrium, a skybridge, a rooftop pool and a broadcast mast |
| Industrial & Harbor | 12 yards with freight, fuel, silos, machinery, trucks and a tug slipway, plus roadside cranes and shoreline marinas |
| Urban Park | Canopy trees, shrubs, flowers, two benches, a circular flower bed and a picnic table |
| Race Festival (Fans) | Spectators and four types of hospitality tents close to the road |

Each zone has its own [normal-lit sheet](normal-map-lighting.md). The 32 building and yard designs use 192 × 192 cells. Park furniture and festival tents occupy four 128 × 128 cells each on separate sheets. They share trees, flowers and spectators with Meadows. Tents only appear in the Cityscape spectator recipe. All five sheets reserve [shaded magenta for paint](environment-authoring.md#environment-paint-masks) and leave a transparent gutter around every cutout.

The cell location and brush seed choose the shape and finish. Consecutive addresses on a frontage alternate between two sets of shapes. Back streets sample the full catalog at every address, so occasional repeats are possible. Nearby roofs sometimes share a finish. The six finishes vary by district and material, so slate and aged copper stay within a smaller range. Cargo bays use different colors within one yard. The finish also varies planting, fence runs, driveway occupancy, loading lights and wear. Changing density preserves the appearance of surviving lots. These choices use no gameplay randomness and add no fields to a saved track.

The editor, flyover and race build stamps on demand. The car paint key identifies shaded pigment after the lighting bake. The renderer recolors one cell at a time and lights its skylights at night, then caches the complete stamp by shape, finish and lighting in the existing 10 MiB cache. Sheets stay at their original resolution without full-size tinted copies. Each roof turns with the street at equal horizontal and vertical scale. The sun stays fixed in world coordinates and towers project longer shadows. Brick courtyards, planted plazas and service yards reuse the Cityscape brush textures.

Paint a broad band along the road. Building centers follow two rows offset by 142 and 264 world units on each side of the road and its splits. Spacing follows the length of each offset curve so the outside of a turn fits additional addresses. Farther from the road, buildings use a regular grid. Manual scenery takes priority. Bins and shelters are available as manual props. Cityscape shorelines have a limestone quay, a wet steel edge, collared bollards and paired tire fenders. Amber lamps cast light onto the stone and reflect in broken streaks on open water. The water mask clips the reflections and snow suppresses them.

Old Town adds fenced gardens, steps, three driveways with occasional parked cars, warm entry lights and café terraces. Downtown uses cool stone, shared plazas, recessed parking entrances and longer shadows. The oval glass atrium casts a rounded shadow. Other towers keep their rectangular footprint. Industrial combines amber loading lights, worn tire bands and a service rail. Roadside container yards, winches and breakbulk yards can extend a crane boom over the road. Its open truss and cast shadow stay below cars and signs. Painting Industrial along a clear bank can add a pier with a pair of yachts, a harbor tug or a loaded barge. The placement check samples the bank and the water under the berths and respects authored scenery and roads. These details are cached artwork with no collision or active lights.

Paint near or across a **Street** to change its finish. Old Town lays worn stone setts, Downtown uses smoother paving and Industrial uses weathered asphalt. Industrial streets use the unmarked road strip with a concrete wear layer. Loading aprons use worn concrete under the truck ruts. Both keep painted parking bays confined to the ground brush. The renderer blends paint within 176 world units of each road segment, so a stroke can stop at the sidewalk. Density still controls scenery. Changing the seed or density leaves the road finish stable. Park and Festival have no road finish. Dirt, ice, surface transitions and raised structures keep their own materials. The flyover uses matched colors at its reduced scale. Paint and erase refresh the editor after stroke release. The original surface, road width, markings, handling and replay data stay unchanged.

Each painted Cityscape district meets the road at the curb, even at 1% density. Old Town uses a 20-unit warm stone sidewalk. Park and Fans keep the same width in muted stone and brick. Downtown widens to 27 units with cool paving, planted tree pits and cool-white lamps. Docks use 20 units of weathered asphalt with tire wear, faded yellow markings and steel fencing. Amber security lights pick out the gates at night.

The editor and race bake the edges and lights below ground-level lanes, clipped to land. The flyover uses the same widths with simplified colors. Each side reads paint from its own curb to the first address. Paint just behind the sidewalk takes priority so a corner of a cell crossing the road cannot break up a continuous frontage on a diagonal. Erase that strip of zone paint to remove the walk. The first row of addresses sets the spacing of the trees, lamps and gate openings along bends, including empty lots. Density, shuffle, prop exclusions and missing buildings leave the curb intact. Saved tracks and driving surfaces stay unchanged.

Front-row homes and offices connect their steps, driveways and lobbies to the sidewalk. Back streets still join adjacent properties. Industrial lots share a loading lane, pipe run and service rail. Adjacent gardens and plazas share a continuous ground layer. At a change of district, each side blends into the same strip of weathered concrete. A striped crossing and gate marker identify an entrance to the docks. The planner fits both halves of each connection to the same point and tangent. The connection must be the closest compatible choice on both sides. Connections inside the block depend on which buildings survived placement. A missing building leaves room for planting behind the sidewalk. Trees and shrubs can fill the space left by rejected buildings in a painted district. The back streets use fixed grid edges so their pavement stays level as building positions vary.

At night the building finish selects a repeatable lighting scheme. Some homes go dark while cafés keep a warm entrance. Downtown uses rose, cyan and violet tubes that follow the roof plan. The helipad stays clear. A matching pool of light falls on the pavement. Dock gates, crane tips and pier heads have small signal lights, with broken reflections on the water. These are static details baked into existing stamps and ground layers. They have no relationship to the start lights or checkpoints.

The placement window includes an extra spacing margin for Cityscape so the editor and flyover see the same planting as the full race. Connections are computed when preparing the layer. Building textures blend into neighboring courts, and the flyover cache distinguishes the shape of each connection. The race uses the existing tile budget and draws no extra pavement during driving.

Only the active environment's paint and zone layer is visible. Switching
between environments warns when hiding existing artwork; it never converts
or deletes the other environment's artwork. The optional
`cityscapeAppearance` field is independent of the legacy Meadow layers.

Select a connected region with the Zone tool's **Select** mode. Its density
slider changes that region without repainting or reshuffling it. The editor
shows stored cell tints, the selected footprint and rejected brush previews.
Props can be placed over zones. Placement suppresses only
conflicting generated objects near the prop, while compatible low vegetation
can remain under a canopy. Removing the prop restores the deterministic
scenery. These appearance changes do not alter track physics, replays or
race signatures.

### Desert zones

Use **Tools → Zones** on a Desert track. All scenery uses a straight overhead view. Paint at high density and use **XL** for a row of large resorts along a straight. Paint both sides of the road for a boulevard. On a bend, leave extra space on the outside.

| Zone | Placement and details |
| --- | --- |
| Red Canyon | Joined sandstone shelves with eroded edges, scree and taller rock faces on upper terraces |
| Oasis | Clusters of palms, flowers and moonlit glades, with reeds along existing water |
| Route 66 | Eight diners, motels and stations with worn asphalt entrances and illuminated signs |
| Ghost Town | Lanterns, wagon ruts, timber walks and a rare passenger still waiting for the bus |
| Casino Strip | Eight resorts, red carpets, illuminated pools, palm planters and a tapered gold-edged promenade |
| Area 51 | Concrete checkpoints, runway lights, rotating radar and occasional signs of a close encounter |
| Rally Camp | Smaller fan groups behind amber safety rails, four service tent layouts, tire ruts and campfires |

The `desertAppearance` layer uses the existing paint and zone encodings. Rally Camp uses the shared `spectators` key. Switching environments retains every layer. The editor checks the combined zone count before measuring large exports against the file limit. Erasing every Desert edit removes the empty layer on export. Courses use the same geometry and replay rules.

Resort centers follow the road at a setback and pitch of 182 world units. All resorts span 172–178 units. Paint across the building center to place a resort. A tight bend may leave a gap if the full footprint would overlap the road or another property. The 27-unit promenade follows the painted side only. Its lighting and palm crowns are cached with the road and clipped to land. Normal-lit rooftops, colored pools and signs are cached in the zone tiles. Night races with motion enabled use the spectator animation clock for transparent marquee bulbs, roulette highlights and fountain jets. Reduced motion, editor and flyover retain the illuminated static pose. A stable cell roll reserves 9% of Ghost Town building choices for the bus stop and 9% of Area 51 choices for the two incident variants combined.

The promenade narrows over one 32-unit cell beyond the painted ends, with fixtures confined to painted land. Outpost entrances face the nearest road. The 166–177 unit wide lots place a 48-pixel parked car at about 32 world units, just under a racing car. A narrow stroke must reach the 182-unit frontage. Vegetation can still occupy clear ground around a rejected lot. The rock, grass and terrazzo brushes use the same signed mask gutters as the other worlds, with a softer Desert transition and the dunes’ ambient color. They never change the road material.

Scenery uses the terrain already drawn by the author. On a hillside, shadow length follows the slope under each landmark, shortening uphill and stretching downhill. The silhouette turns with the object while the cast direction stays fixed in world space. Daylight and shorter moonlit shadows bake below the artwork. This changes neither the height field nor the car’s path.

Outpost lamps use cropped poses around their actual fixture locations. Nine fit one standard animation slot. Paint all four poses at their original coordinates on a sheet up to 972 × 1620. When a smaller layout fits, copy the marquee and roadside bulb strips at native resolution into a single packed texture and release the drawing sheet. Phaser's trim metadata keeps the original center and rotation. After editing these fixtures, run `node qa/visual/atlas.mjs --environment desert` to check the full glow and sampling border of each variant.

For ordinary Desert races, select the static tile resolution against the original 22 MiB budget before cropping. Keep all nonzero alpha, a transparent filter margin and the edge gutter. Skip fully transparent textures. The editor and larger courses with separate roadside and distant budgets keep their existing tiling. The shadow masks use 64 pixels per cell and occupy at most 768 KiB of CPU canvas space for all three sheets. Driving has no new shadow pass.

Use `node scripts/desert-ground-generate.mjs` and `node scripts/desert-outposts-generate.mjs` to regenerate procedural sources with Chromium. The outpost generator also needs ImageMagick. The habitat, casino and manual prop sheets are authored source images. After changing a source, [rebuild its normals and lighting](normal-map-lighting.md), run `node qa/visual/paint-review.mjs` and inspect `node qa/visual/atlas.mjs --environment desert`. For editor and starting grid captures run `node qa/visual/district-review.mjs --environment desert`.
