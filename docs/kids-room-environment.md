# Kids’ Room

A Kids’ Room circuit starts on royal-blue carpet. Use **Textures** to lay hardwood, wool or quilt. Erasing paint reveals the carpet. At night the ground glows with scattered stars, dashed constellations and small crescent moons. The same seeded pattern continues through soft paint boundaries.

## Build a lap

1. Paint hardwood around the grid. Sweep Laundry Room across the first turn. Widen the stroke outside the bend to make space for washing machines and baskets.
2. Use wool through the middle section. Run Pillow Fort down one side and Toy Railway along the other. Paint Art Desk at the foot of the climb.
3. Raise a broad strip with the existing terrain tools. Level one has ruled paper with layered page edges and crayon doodles. Level two has a walnut tabletop. In motion, a thick stack of paper with colored dividers forms the exposed side. Give Brick City space on the summit.
4. Return on a quilt past Under the Bed and put Toy Grandstand alongside a straight. Select a connected zone to tune its density or use the shuffle control when painting another patch.

Elevation follows the terrain the builder draws. Painting a texture or a zone never creates a hill. The editor overview and flyover simplify terrain while the race uses the full page and tabletop materials.

| Road surface | Grip cue over the room material |
| --- | --- |
| Street | Cream stitched binding, dark tape and white dashes |
| Dirt | Rough torn kraft edges and tan dashes |
| Ice | Glossy film and twin cyan rails |

Bridge decks retain their opaque surfaces. All three surface IDs, grip, elevation and collision rules are unchanged.

## Places along the road

Zones dress both the verges and the room beyond them. Brush along a single verge for an asymmetric stretch. A stroke through the center can reach both sides. Nearer verge paint takes priority. Bridges and jumps retain their original construction, and the edge treatment stops at the juice. Density and shuffle change the surrounding builds while the roadside stays continuous.

| Brush | Saved ID | At the wheel | Beyond the curb |
| --- | --- | --- | --- |
| Laundry Room | Mint tile, grates and bubbles | Glazed washroom floor, hot and cold hoses, suds, pegged laundry and rows of washers |
| Pillow Fort | Piped cushions and warm bulbs | Quilted panels, draped fabric, light strings, pennants and pitched blankets |
| Brick City | Studded blocks and a concrete curb | Miniature streets, crossings, plazas, towers and a lifting crane over a construction site |
| Art Desk | A ruler and crayon trails on ruled paper | Taped drawings on a shared wooden worktop with pencils and spilled paints |
| Toy Railway | Wooden sleepers, rails and signals | A passing loop, sidings, platforms and a steam shuttle with a tender and optional passenger coach |
| Under the Bed | Timber posts and bands of slatted shade | A scalloped valance, crossbeams, night stars and eyes in the shadows |
| Toy Grandstand | Checkered barriers and floodlights | Curved tiers of toy fans, stairs, a concourse and lighting rigs |

The room is drawn in world coordinates. Narrow strokes use the same building scale as the room interior. The laundry, fort, brick and art desk lots sit 246 units from the road center at 270-unit intervals. Depots and bed frames use a 182-unit setback and spacing. A building needs the full clearance for its footprint. In a broad area, cells with at least ten contiguous cells of the same kind along both axes use the room plan. Large structures have dedicated sites clear of the room’s main features. Reserved space stays open when a hand-placed obstacle displaces a building. Tents can span 262 world units against an 87-unit road. The crane boom spans 450 world units. The grandstand keeps a road-facing front row.

Each scene has a 768 × 512 source panel. The origin, scale and addresses in `kidsRoom/floorPlan.ts` align the repeated artwork and building sites across positive and negative tile coordinates. Check the interior, perimeter and both sides of the zero axes when moving sites. The zones remain optional scenery. Low density lets more of the underlying texture show through. The normal texture brush still paints hardwood, wool and quilt independently.

The existing six manual prop IDs still represent obstacles. Their overhead frames rotate with the world. The plush slot uses a bear, rabbit, kitten and puppy. Zone plush use the same silhouettes with six keyed finishes. Only the shaded mask in the source image is magenta. Four brick builds use regular stud spacing and aligned top faces.

Zone items are decorative. Placement respects the road, water and hand-placed obstacles. Only brush cells are saved. Socks, yarn, pillows and studded brick builds are exclusive to zones. Keep these out of the manual obstacle catalog and replay verifier.

## Race motion

The WebGL race renderer splits each landmark into fixed artwork in the existing tile and a set of moving parts in a single route atlas. The printed roads, platforms and lawns stay anchored as the camera moves. The editor, flyover, Canvas and still views keep complete illustrations.

- **Toy Railway** uses the same main line as the printed rail yard. Paint a continuous strip around a horizontal track to give the train space to move. The planner reserves a 38-unit band on either side of the centreline, splits it around roads including branches, terrain and placed obstacles, and leaves a 10-unit inset at each end. Usable runs start at 160 units. A 282-unit run adds a coach, and runs over 960 units split into shorter shuttles. Compact depots have their own train. The boiler, roof, funnel, rods, steam, signal and barrier share the same clock. Night adds a beam and lit windows.
- **Brick City** raises roofs over shaded wall faces. A large construction site needs room for the entire crane swing. The arm, shadow and dangling load share a pivot.
- **Pillow Fort** separates the tent fabric and swinging string lights. **Laundry Room** spins the wash behind the door and floats bubbles above the machines and baskets.
- **Art Desk** lifts the sketchbook, turns a page corner and moves a pencil across the paper. **Under the Bed** has blinking eyes, a felt kitten and orbiting stars. **Toy Grandstand** staggers the spectators by row beneath the awning.

The room plan uses the race clock and deterministic site phases. Returning to a site resumes the same motion. A site that cannot accommodate the moving object keeps its ground artwork. These are visual layers only. Neither the train nor the crane participates in collisions or replay state.

## Persistence and cost

The optional `kidsRoomAppearance` contains `texturePaint` and `sceneryZones`. Slot 0 is hardwood, 1 wool and 2 quilt. The existing chunk and signed row codecs apply. Meadow retains the root fields. Cityscape uses `cityscapeAppearance` and Desert uses `desertAppearance`. The editor snapshots and saves all three nested layers in a stable order. Changing themes hides inactive layers. Clearing or exporting empty layers omits them. There is no automatic painting or migration. Preserve the original before editing a decorated track with a client that predates this field.

Ground and paint use the same world-aligned night tile variant. Stars are drawn during tile creation. Plush recoloring occurs when caching a sprite. Roadside patterns are baked into the shared road tiles. Their editor cache keys include nearby zone bands and shoreline changes. The same bounded stamp cache holds toys and buildings. The paper and walnut rims follow the existing terrain contours in the baked hill tiles. With motion enabled, Medium and High WebGL races add [moving terrain details](terrain-elevation.md#race-relief) such as pinwheels, gear pairs and folded paper planes on a separate shared mesh. These work without room zones. Snow keeps its own surface treatment. The manual, bedroom and plush atlases use the normal-map and paint checks in [environment authoring](environment-authoring.md).

The room backgrounds and landmarks share the existing static scenery chunks and their 22 MiB budget. Only active Kids’ Room zones create a scene plan. The renderer bakes even a painted tile with no standalone buildings. The mask clears the full road, branches, bridge decks and authored terrain, preserving water, hill rims and route markings. A one-cell border keeps rounded corners and binding consistent across tiles. The last day or night panel per used kind is reused across edits, up to seven panels (10.5 MiB of uncompressed RGBA). The flyover reuses visible tile canvases under a separate 3,145,728-pixel target. Animated races also build one transparent cutout atlas, capped at 2048 × 2048 pixels. The atlas contains only appearances used on the route. The same frame can serve every train, station or matching building. The scene index covers each moving object's full travel across tile boundaries. The renderer updates vertices and indices only for visible meshes and releases the sheet with the zone renderer.

For WebGL races with motion, full scene tiles of equal resolution and layer count share texture pages up to 2048 × 2048. The planner fills complete rectangles, keeping the existing texels and one-pixel gutters within the same static budget. The floor and the parts that cover a ground car still draw separately, with the original tile’s item list supplying the player outline test.

Dense routes use a single pixel read per page during preparation for tiles at half density or lower. The renderer skips blank overhead frames and trims empty margins or wide transparent strips. The test includes the gutters and preserves a one-texel margin around every nonzero alpha sample. A painted edge keeps both of its original endpoints so adjacent tiles line up when the camera turns. Higher density pages skip the read. No pixels are read or textures uploaded to animate the scene. Partial tiles, the editor and Canvas keep their existing texture paths.

During a race the padded camera window keeps nearby lamp batches and zone textures resident. The renderer checks those candidates against the rotated camera before submitting sprites, including the complete light pool and its fixture. A turn can reveal the same sprites immediately. Headlight shadows retain all 32 strips and only build a mesh when a car actually blocks a ray.

## Verification

Run `npx vitest run tests/presentation/roomTracks.test.ts tests/phaser/roomGeometry.test.ts tests/phaser/roomTileRegions.test.ts tests/phaser/sceneryZoneRenderer.test.ts` for route clearance, timing, atlas packing, culling and disposal. For the 120 FPS target, compare the same painted lap on a Galaxy S25 at Medium in daylight and darkness. Include a broad railway and a crowded grandstand. Check the 8.33 ms frame budget, warm texture uploads, repeated laps and thermal behaviour. A desktop WebGL capture alone cannot establish the phone frame rate.

Run `node qa/visual/district-review.mjs --environment kids-room --measure` for a disposable course with every brush, both light settings and race samples. Use `node qa/visual/paint-review.mjs` to audit the shipped art. Review touch targets and roadway contrast at driving zoom. Verify the replay bundle against the base revision before shipping.

The four-environment regression in `tests/application/cityscapeAppearancePersistence.test.ts` draws a disposable circuit, paints a distinct texture and zone in every environment, switches through all four, saves, opens a fresh editor, exports and imports into separate storage. The browser check in `qa/browser/indexeddb-track-library.spec.mjs` reloads four packed layers and compares every zone cell and paint sample.

The domain regression tests cover layer isolation, empty omission, expansion and packing. Application tests cover local storage, import, sharing, challenge projection and undo. Placement tests compare full and windowed planning, clearance, orientation and stable variants.
