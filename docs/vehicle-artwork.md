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
