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
The Vintage asset is currently a 256 × 116 WebP derivative of the supplied art
with a validated content hash; the full-resolution original may replace it
with matching asset-dimension tests. Verify garage, setup and actual race on
mobile/desktop and confirm server settlement and repeated equip after reload.

As the Legendary vehicle skin, moving Vintage players emit the shared gold-star
trail from behind the car. It uses the bounded scene particle pools and visual
clock, and follows the existing quality and reduced-motion rules. Vintage keeps
its own body artwork and does not inherit the equipped paint's neon or glitter.


## Paint rarity race effects

The existing paint palette order remains authoritative: Rare adds
paint-matched neon under the car. Super rare adds the same neon, tiny
five-point gold stars trailing the rear and a metallic body finish. Factory, Common, Uncommon and legacy
paints are unchanged. No drop rate, ownership,
protocol, physics or replay changes. The Vintage skin overrides paint artwork
and its effects. Solid Nearby players use the paint already in their lineup;
AI and saved translucent ghosts do not gain these effects.

The neon is a cached 64 × 64 color-specific soft-light texture and a pooled
Phaser image, not a camera bloom/filter pass. The light follows the body
transform and stays between contact shadows and the body on both world
elevations. The day/night alpha is fixed. Two native star pools share a live
limit of 8/16/32 (Low/Medium/High); stars emit at the rear using a visual-only
random sequence and are advanced by the unpaused presentation clock. The
local car must move before emitting. Reduced motion and Canvas retain the
static glow but omit glitter. Scene teardown releases images and emitters;
small reusable textures are retained. No extra full-screen render target.

Metallic paint uses the existing factory-hue paint mask so the reflected
bands stay on the painted panels. Medium/High WebGL generates one padded
24-direction atlas per equipped Super rare body at scene boot. A pooled image
follows each solid car's dimensions, rotation and bridge depth. Its frame
tracks the world light's direction relative to the car, with daytime intensity
from RaceSun and a cool night fill. Texture generation and pixel reads stay
outside the race loop. The garage preview, Low quality, Canvas and reduced
motion bake a static studio reflection into the diffuse bitmap. Nearby uses
the same material from its existing car and paint data. This cosmetic can be
reverted independently of the paint inventory and race state.

Verify all paint tiers on day/night races, ramp/bridge layering, Nearby and
pause/restart. Run the focused paint-effects and vehicle-renderer tests, then
the standard gates. Check Android frame pacing against the same race with
factory paint before expanding the effect to a real-time bloom filter.
