# Kids’ Room

A Kids’ Room circuit starts on royal-blue carpet. Use **Textures** to lay hardwood, wool or quilt. Erasing paint reveals the carpet. At night the ground glows with scattered stars, dashed constellations and small crescent moons. The same seeded pattern continues through soft paint boundaries.

## Build a lap

1. Paint hardwood around the grid. Sweep Laundry Room across the first turn. Widen the stroke outside the bend to make space for washing machines and baskets.
2. Use wool through the middle section. Run Pillow Fort down one side and Toy Railway along the other. Paint Art Desk at the foot of the climb.
3. Raise a broad strip with the existing terrain tools. Level one has ruled paper with layered page edges and crayon doodles. Level two has a walnut tabletop. Give Brick City space on the summit.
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
| Laundry Room | `kids-laundry` | Mint tile, grates and bubbles | Washers, baskets, detergent and socks |
| Pillow Fort | `kids-cozy` | Piped cushions and warm bulbs | Peaked blanket tents with plush toys |
| Brick City | `kids-bricks` | Studded blocks and a concrete curb | Layered towers, a firehouse and a crane |
| Art Desk | `kids-crafts` | A ruler and crayon trails on ruled paper | Sketchbooks, watercolor trays and task lamps |
| Toy Railway | `kids-toys` | Wooden sleepers, rails and signals | Platforms, engines and freight cars |
| Under the Bed | `kids-bedtime` | Deep shade, wooden posts and pairs of eyes | Bed frames, blankets and night lights |
| Toy Grandstand | `spectators` | Checkered barriers and floodlights | Tiered stands full of plush spectators |

Each landmark has four overhead designs. Broad frontages can fit builds up to 178 world units across, about twice the road width. Compact builds fit closer to the curb. Elsewhere the room uses a regular grid. Lots follow road orientation, and intersecting corners on bends compete for space. Only occupied lots displace smaller toys. A thin stroke may have room for just the edge treatment.

The existing six manual prop IDs still represent obstacles. Their overhead frames rotate with the world. The plush slot uses a bear, rabbit, kitten and puppy. Zone plush use the same silhouettes with six keyed finishes. Only the shaded mask in the source image is magenta. Four brick builds use regular stud spacing and aligned top faces.

Zone items are decorative. Placement respects the road, water and hand-placed obstacles. Only brush cells are saved. Socks, yarn, pillows and studded brick builds are exclusive to zones. Keep these out of the manual obstacle catalog and replay verifier.

## Persistence and cost

The optional `kidsRoomAppearance` contains `texturePaint` and `sceneryZones`. Slot 0 is hardwood, 1 wool and 2 quilt. The existing chunk and signed row codecs apply. Meadow retains the root fields. Cityscape uses `cityscapeAppearance` and Desert uses `desertAppearance`. The editor snapshots and saves all three nested layers in a stable order. Changing themes hides inactive layers. Clearing or exporting empty layers omits them. There is no automatic painting or migration. Preserve the original before editing a decorated track with a client that predates this field.

Ground and paint use the same world-aligned night tile variant. Stars are drawn during tile creation. Plush recoloring occurs when caching a sprite. Roadside patterns are baked into the shared road tiles. Their editor cache keys include nearby zone bands and shoreline changes. The same bounded stamp cache holds toys and buildings. The paper and walnut rims follow the existing terrain contours in the baked hill tiles. Snow keeps its own surface treatment. The manual, bedroom and plush atlases use the normal-map and paint checks in [environment authoring](environment-authoring.md).

During a race the padded camera window keeps nearby lamp batches and zone textures resident. The renderer checks those candidates against the rotated camera before submitting sprites, including the complete light pool and its fixture. A turn can reveal the same sprites immediately. Headlight shadows retain all 32 strips and only build a mesh when a car actually blocks a ray.

## Verification

Run `node qa/visual/district-review.mjs --environment kids-room --measure` for a disposable course with every brush, both light settings and race samples. Use `node qa/visual/paint-review.mjs` to audit the shipped art. Review touch targets and roadway contrast at driving zoom. Verify the replay bundle against the base revision before shipping.

The four-environment regression in `tests/application/cityscapeAppearancePersistence.test.ts` draws a disposable circuit, paints a distinct texture and zone in every environment, switches through all four, saves, opens a fresh editor, exports and imports into separate storage. The browser check in `qa/browser/indexeddb-track-library.spec.mjs` reloads four packed layers and compares every zone cell and paint sample.

The domain regression tests cover layer isolation, empty omission, expansion and packing. Application tests cover local storage, import, sharing, challenge projection and undo. Placement tests compare full and windowed planning, clearance, orientation and stable variants.
