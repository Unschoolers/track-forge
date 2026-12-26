# Racer motion previews

Create one player per visible portrait. Supply elapsed milliseconds from the same monotonic clock for samples and taps, starting at zero.

```ts
const player = createRacerMotion(racerRigs['src/assets/avatars/s1-red.webp'])
player.tap(1800)
const xy = player.sample(2000)
```

Draw the indexed triangles using player.indices and player.uv with the original uncropped texture. XY pairs are normalized to the source rectangle with Y increasing downwards. Allow margin for overshoot. Copy the returned array if retaining a frame, since the next sample overwrites it. The six-second idle continues through the reaction. Taps during the 2400 ms reaction return false.

## Fit another pose

1. Map the full artwork to 420 × 560 coordinates by scaling each axis independently. Keep transparent margins.
2. Add the asset path in rig.ts. Mark hip, neck, head, visible eyes (center, horizontal radius and slope), hair, reaching arm and prop or opposite arm.
3. Choose lean direction, gesture displacement and lift. Keep painted objects close to their original positions. New silhouettes or hidden fingers require separate artwork.
4. Run `npx vitest run tests/presentation/racerMotion.test.ts`. Inspect blinks, overlapping limbs, prop edges and the transition to idle at card size.

This phase provides geometry and timing only. No game renderer is connected. Profile on target devices before enabling in the UI.
