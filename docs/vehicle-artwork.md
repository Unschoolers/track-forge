# Vehicle artwork contract

The four vehicles are the same gameplay cars. This is strictly a visual redesign:
no physics, collision bounds, car ratings, AI, replay format or multiplayer
protocol changes. The shared race and flyover artwork renders at 88% of its
authored size. The roof mount stays fixed. When another car is close to the antenna tip
at the same elevation, the race renderer shortens the apparent mast and
draws the selected ornament closer to its own roof. Its normal size and
spring motion return continuously as the cars separate. This works for
local opponents and Nearby racers. Finished opponents and replay ghosts
do not displace the ornament. No identity or loadout changes are saved.

- `src/assets/vehicles/` contains four individually generated, transparent,
  cropped WebP images (768 px wide, approximately 255 KiB combined). The blue
  coupe has silver shoulder swooshes rather than the red muscle car's center
  stripes. The rally hatch and open-bed pickup have distinct silhouettes.
- `src/presentation/vehicleBitmapArt.ts` owns the asset URLs, dimensions and
  local bounds; +X faces forward. The original body lengths are preserved,
  with heights derived from each image's aspect ratio. Startup validates and
  decodes all four assets once; failed loading is surfaced by the existing
  retry screen.
- `src/phaser/rendering/vehicleSpriteRenderer.ts` registers four shared GPU
  textures and reuses a scene-owned image pool. Race bodies, skins, paints, ghosts
  and normals use high-quality resampling once at load, at 96 px per unit of
  render pixel ratio. Cached bodies are replaced if render density changes.
  Menus retain original artwork. Bodies keep the same landing
  scale and bridge classification, with player-last ordering, shadows below
  and brake lights/topper/boost effects above. Scene teardown destroys images,
  not the reusable textures.
- The setup flyover and car picker use the same bitmap URLs and proportions.
  The shared picker CSS constrains the image box and uses contain scaling in
  both solo setup and the Nearby lobby, independent of source resolution.
  `vehicleArtwork.ts` retains the existing visual geometry for fixtures,
  covered-player outlines, translucent replay ghosts and pre-boot component
  tests. No generated textures or per-car canvas allocation in the render loop.

## Check and rollback

Compare all four cars in the picker, day/night flyover, day/night race, nearby
race and elevated bridge segments. Run focused component tests and
`npm run verify`; check physical Android frame pacing and lamp alignment.
The new images have natural proportions; Blue is slightly wider than the old
vector shape without affecting collision. Roll back this visual PR if pacing
or visibility regresses; no migration.

## Vintage Cup collectible

The December 7 special Cup grants an independent permanent Yellow body skin to
final podium ranks (including ties). The server stores an optional Vintage
ownership/equip state, separate from paint and racer outfits; legacy inventories
remain valid. The existing revision-checked cosmetic endpoint handles equip and
restore-stock operations. The garage exposes both actions and the current body.
The local race, solo picker and flyover use the same transparent bitmap and
original Yellow body length. AI and remote peer cosmetics retain existing
artwork/protocols; the skin has no effect on vehicle identity, physics or scores.
The 768 × 348 Vintage sprite retains the original 256 × 116 aspect ratio. Verify garage, setup and actual race on
mobile/desktop and confirm server settlement and repeated equip after reload.

As the Legendary vehicle skin, moving Vintage players emit a distinct, much
larger gold-star trail from behind the car. Legendary star size follows body
height (the solid five-point shape is approximately 47–83% of that height,
measured by its outer diameter); Medium/High emit a paired left/right burst,
Low emits one. The shared texture has a darker contour for bright backgrounds;
Super rare retains its original size and emission rate. Both use the same two
height-layer pools and combined 8/16/32 live particle cap, visual clock and
520 ms lifetime. No additional shader, texture pass or continuous bloom.
Reduced motion and Canvas omit animated stars; translucent ghost bodies never
emit Legendary particles. Vintage retains its signature trail with every finish. Compare
Playroom at the same camera zoom, quality and device before/after; check
visibility, bridge layering and frame interval p95/p99. Device verification
remains required.


## Equipped finishes, wheel effects and Legendary trails

All equipped-car selectors and the race/flyover must consume the same confirmed per-car `ShopAppearance` (or the same ownership-validated fallback). `createPaintedVehicleBitmap` is the shared body renderer: its appearance argument requires an explicit finish, including Matte, so omitting finish cannot silently select a rarity effect. Static catalog/award icons may intentionally show factory artwork; authoring and legacy inputs explicitly request Matte unless previewing a selected finish. Preserve the authored lighting in the base artwork, but only an explicitly selected reflective finish generates a reflection mask or added reflection. The car picker and selected-car hero share their DOM artwork adapter and include finish in appearance invalidation. A change to a finish must refresh both without changing the body color. In a host-car locked Nearby lobby, the guest has not yet received the host's paint; preview factory color while retaining the guest's known skin and finish. The actual lineup supplies the host paint.

Paint rarity governs drops and unlock costs. Bodies start in Matte and have no automatic glow or glitter. Each car can use one permanent finish across all of its unlocked body colors. Metallic, Chrome and Pearlescent are separate unlocks. Neon, tire streaks and tire smoke each have their own color drawn from paint unlocked anywhere in the garage. The factory body does not provide a swatch. Fixed artwork keeps its body and saved equipment, and still displays owned Neon. Legendary skins retain their own star or smoke trails.

The scene stages diffuse textures by car, body, paint and finish before the first frame. The body mask confines highlights to painted panels. Chrome sharpens bright reflected bands and adds a subtle smoked tint to the painted panels between them. Pearlescent has stronger teal, violet and warm reflected hues that shift with the heading; its broad, colored highlights remain distinct from Chrome's sharp mirror bands. Medium and High WebGL use a reduced mask and a pooled shader whose light direction follows the car's heading. Low quality, Canvas and reduced motion use baked reflections. Stock cars and bundled Legendary bodywork use the same authored source and alpha-mask workflow as Content Studio uploads. The stock magenta sources and masks are authored companions, not a selection inferred from incidental factory colors. Each stock factory retains its original artwork and dimensions. The eight companion files add approximately 8.8 MiB of decoded RGBA image data at startup. All three images per car are decoded and dimension-checked before the stock set is exposed. A missing or mismatched asset fails startup with the car and resource identified.

`vehicleArtworkDescriptor` resolves each stock, bundled or registered Studio body to its factory URL and bitmap, pixel dimensions, paint source and mask, mask-derived paintability, world bounds, and matching normal-map key and URL. RaceSun preloads the normal list derived from those same descriptors. Uploaded Studio art currently has no normal map and uses its own paint mask when supplied. Fixed artwork has no paint mask. Missing or mismatched skins resolve to the actual stock body. Finish and effects remain in the shared `ShopAppearance` applied to these resources by the common renderer. Stock normal maps remain unchanged and independent of paint. Each recolorable bundled Legendary factory WebP has a magenta `-key.webp` and lossless `-mask.webp`. For bundled Legendary artwork, generate the mask from the final encoded key with the Studio importer; stock companions retain their explicitly authored panel selection. Santa's Sleigh has fixed paint artwork and its own candidate normal map. Render the factory finish from that pair using Yellow for Vintage and Lime (paint ID `cyan`) for Monster Truck. Keep all three files at identical dimensions. Copying a bundled skin in Studio imports its key and regenerates the mask.

Neon uses a cached 64 × 64 color texture and a pooled image between contact shadows and the vehicle on both bridge layers. Legendary particle pools share a live 8/16/32 limit across elevations. Pause freezes those particles, and reduced motion and Canvas retain Neon without particle animation. AI uses stock art. Replay ghosts use an unlit gray silhouette. In [Nearby races](lan-multiplayer.md), Ready takes a snapshot of the equipped appearance. Each live slot uses its own finish, Neon and tire effects, even if two drivers use the same skin. Rematch takes a new snapshot.

Only skids on asphalt take a custom streak color; colored tracks are 25% wider with higher initial opacity (92% instead of 52%), with the same fade, segment budget and draw count. Asphalt braking and slip-driven tire smoke take the selected smoke color independently of streaks, including during Shop test drives. Without an equipped or trial color, tire smoke remains neutral. Dirt, ice, exhaust and weather keep their original colors. Birth records keep the emitter and bridge layer. Remote motion contributes presentation only and shares the current particle budget. The full race pool stays capped at 90 particles on Low and 180 on other qualities.

Each public Shop trial replaces a single cosmetic for the drive. The Garage preview, trial, purchase reveal and race combine that choice with the driver's other equipment. Network loss retains the currently connected account's last confirmed race appearance in memory. Sign-out and account changes clear that projection. Mission and wallet writes still require the normal online account flow.

Verify day and night, bridge layering, pause and restart, same-model Nearby opponents, fixed artwork, and the static graphics paths. Compare matched Android frame times before expanding shader and particle use.

## Monster Truck preview artwork

The Green Monster Truck skin uses a 1.4× visual length multiplier (50.4 world
units instead of the stock Green's 36), preserving its source aspect ratio
and stock center. Only this skin's bitmap bounds grow; stock cars, Vintage, physics and
preview isolation remain unchanged. The Monster Truck replaces Legendary
stars with dark gray exhaust smoke at two side outlets between the wheels.
Outlet coordinates follow the rendered body center, scale and rotation.
Smoke expands and fades using the cached race cloud texture, with two outlets
on Medium/High and alternating outlets on Low. Smoke and stars share the
existing 8/16/32 live cap across both bridge layers; stationary, paused,
reduced-motion and translucent ghost bodies emit no new particles. The artwork
has no unambiguous exhaust tips; the side-gap locations are art direction
and should be verified on-device. The local Monster Truck also uses one pooled, body-sized tread overlay on Medium/High WebGL when reduced motion is off. It scrolls a repeating interior strip from the existing artwork using signed speed and the unpaused presentation delta; speed-dependent blur reduces strobing. Tire edges, fenders, base lighting and physics remain unchanged. Low quality, Canvas, reduced motion, ghosts and remote peers retain static tires. No per-frame canvas work or texture uploads. The local car now resolves cosmetic skin-specific headlight and brake-lamp anchors in day/night rendering. All four stock-car anchor sets and shadow geometry remain unchanged; verify the skin-specific artwork alignment on a device. Nearby remote light geometry remains stock-based.

## Recorded ghost appearance

New local recordings capture paint, optional skin and neon color at race start. The optional, validated appearance travels through the personal ghost bank and shared creator challenge contract (including Weekly Cup and friend replies). Legacy replays use neutral gray polygons with a thin gray outline. New replays use a scene-owned, unlit silhouette texture with a 42% gray interior and contrasting gray outline, below solid cars on the same bridge layer. The texture is built once from the recorded body at scene startup and removed at teardown. Ghosts have no neon, metallic reflections, star emission, shadows, topper or collision. Paint and skin textures are prepared once when the scene starts, not in the render loop. Pooled images explicitly restore opacity and lighting for solid cars. Appearance does not change ghost keys, race settings, timing or physics. Deploy the API before the client so shared decoders retain the metadata. Verify legacy and new Cup/friend ghosts, day/night, bridge ordering, overlap and Android frame pacing. No schema migration or feature flag.

## Common paint color swap

Blue common paint retains the `cyan` ID but now appears lime; Green common paint retains the `lime` ID but now appears cyan. Ownership and equipped paint require no migration. These IDs also identify paint cans, transaction history, legacy paints and neon selections, so their displayed colors change globally. Mixed client versions interpret these IDs differently until all players update. The spray-can atlas maps the two IDs to their new visible colors.

## Rally and Truck paint color swap

The Rally Rare slot (`green`) now appears Black, and the Truck Uncommon slot (`black`) now appears Green. Existing ownership, equipped paint, can balances, rarity, prices, drop odds, conversions, effects and receipts retain their IDs. The shared paint catalog owns the displayed visual ID, hue and swatch; the sprite atlas and neutral body material use that visual ID instead of the persisted slot. Stock factory artwork is unchanged, and masked Studio factory artwork resolves its matching visible chassis color rather than assuming the chassis ID is a paint ID. No account migration or schema change. Mixed client versions display the swapped slots differently until updated.

## Winter Legends sleigh

Santa's Sleigh (`green:santas-sleigh`) is the final Winter Legends pass reward.
It is reserved for the pass and excluded from Cup rewards and gifts. The
server records permanent ownership in `sleighSkin`. Equipping it restores
any other equipped Green body to owned. Other cars keep their selections.

Use the 768 × 389 WebP in `src/assets/seasonal/winter-legends-2026/car` with fixed colors.
Its rails span about three quarters of the canvas, so a 48-unit canvas width
gives the visible body the same length as Green. Paint choices persist for
other bodies. The sleigh uses Green's lighting profile, dedicated lamp
positions and the shared Legendary star trail. Before release check light
alignment, body alignment and the Garage on a device. Deploy the API and
updated appearance decoders before releasing clients that equip the sleigh.

## Light trails

The Shop's Light trails effect is purchased independently for each car and
uses its unlocked effect colors. Two luminous, fading ribbons originate from
the actual rear-light anchors while moving, independent of braking, drift
smoke, neon and skid marks. The same skin-aware anchors drive the static
Shop preview and on-track rendering, including Test Drive and Nearby peers.
The race effect uses bounded time-based history, resets on recovery and
scene changes, and does not change physics, collision or race timing.

### Overlapping cars

Arcade is a non-contact race. A grounded AI body fades smoothly when its
drawn footprint overlaps the player on the same road layer. For two AI cars
only the one drawn later fades. The player's body remains opaque. Artwork
scale, rotation and elevation determine the overlap. Airborne cars, Nearby
poses and replay ghosts keep their existing treatment. No position, depth,
collision or replay data changes.
