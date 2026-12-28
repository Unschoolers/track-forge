import { drawZoneCrowd } from './zoneArtCrowd'
import { drawZoneFish } from './zoneArtFish'
import { drawZoneLilies, drawZoneReeds, drawZoneStones } from './zoneArtWetland'

export type ZoneArtFeature = 'reeds' | 'lilies' | 'fish' | 'crowd' | 'stones'

/** Draw centered artwork into a cached atlas cell spanning -50 to +50. */
export function drawZoneArt(ctx: CanvasRenderingContext2D, feature: ZoneArtFeature, variant: number, frame: number, night: boolean): void {
  ctx.save()
  switch (feature) {
    case 'reeds': drawZoneReeds(ctx, variant, night); break
    case 'lilies': drawZoneLilies(ctx, variant, night); break
    case 'stones': drawZoneStones(ctx, variant, night); break
    case 'fish': drawZoneFish(ctx, variant, frame, night); break
    case 'crowd': drawZoneCrowd(ctx, variant, frame, night); break
  }
  ctx.restore()
}
