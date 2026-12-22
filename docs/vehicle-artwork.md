# Vehicle artwork contract

The four vehicles are the same gameplay cars. This is strictly a visual redesign:
no physics, collision bounds, car ratings, AI, replay format or multiplayer
protocol changes. The shared race and flyover artwork renders at 88% of its
authored size. Existing light, shadow, topper and ghost geometry is retained.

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
  textures and reuses a scene-owned image pool. The decoded original 768 px
  wide images are registered directly, without a destructive intermediate
  resize. The four shared RGBA textures use about 4.4 MiB of base pixel data. Bodies keep the same landing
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


## Paint rarity race effects

The existing paint palette order remains authoritative: Rare adds
paint-matched neon under the car. Super rare adds the same neon, tiny
five-point gold stars trailing the rear and a metallic body finish. Factory, Common, Uncommon and legacy
paints are unchanged. No drop rate, ownership,
protocol, physics or replay changes. The Garage, picker, live flyover and race
paint the selected body. Rare and Super rare unlock automatic or custom neon
on both stock and Legendary bodies. Legendary stars or smoke take precedence
over ordinary glitter. AI stays stock. Recorded ghosts use a neutral gray silhouette without neon, reflections or particles.

Both bundled Legendary bodies use the same paint source and alpha mask as
Content Studio uploads. Each factory WebP has a matching magenta `-key.webp`
and lossless `-mask.webp`. Generate the mask from the final encoded key image
with Content Studio's vehicle importer. Render the factory finish from that
pair using Yellow for Vintage and Lime (paint ID `cyan`) for Monster Truck.
Keep the three files at identical dimensions. Copying a bundled skin in
Studio imports its key and regenerates the mask. The original paintable
pixels also control metallic reflections. Nearby and recorded racers stage their own body and paint together
so identical models with different finishes can share a scene. Reverting the
presentation changes requires no inventory migration.

The neon is a cached 64 × 64 color-specific soft-light texture and a pooled
Phaser image, not a camera bloom/filter pass. The light follows the body
transform and stays between contact shadows and the body on both world
elevations. The day/night alpha is fixed. Native cosmetic particle pools share a live
limit of 8/16/32 (Low/Medium/High); stars emit at the rear using a visual-only
random sequence and are advanced by the unpaused presentation clock. The
local car must move before emitting. Reduced motion and Canvas retain the
static glow but omit glitter. Scene teardown releases images and emitters;
small reusable textures are retained. No extra full-screen render target.

Metallic paint uses the body-specific paint mask so reflected bands
stay on painted panels. Medium/High WebGL uses one reduced mask per equipped
Super rare body and a pooled, body-sized shader quad per visible metallic car.
The light direction varies continuously with the car's heading. Nearby cars
use the same material; each visible shader adds a standalone draw call, so
compare matched Android captures with multiple metallic cars before claiming
performance is acceptable. Mask creation and uploads stay outside the race
loop. The garage preview, Low quality, Canvas and reduced motion bake a static
studio reflection into the diffuse bitmap. Roll back this cosmetic independently
of paint inventory and race state.

Shop trials supply an explicit finish and optional neon for the local car. The
Garage preview and test drive use the same painted panels, including Metallic
on the original factory colors. Fixed-color bodies keep their original artwork.
The race uses the existing body shader or the baked reflection fallback and
keeps the skin's own trail. Shop paint textures are staged by car, skin, paint
and finish, then removed on teardown. The trial's neon color is selected
independently of the body paint.

Verify all paint tiers on day/night races, ramp/bridge layering, Nearby and
pause/restart. Run the focused paint-effects and vehicle-renderer tests, then
the standard gates. Check Android frame pacing against the same race with
factory paint before expanding the effect to a real-time bloom filter.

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
