import { drawCityBench, drawCityContainer, drawCityFestival, drawCityPlanter } from './zoneArtCity'
import { drawZoneCrowd } from './zoneArtCrowd'
import { drawZoneLilies, drawZoneReeds, drawZoneStones } from './zoneArtWetland'

export type ZoneArtFeature = 'reeds' | 'lilies' | 'crowd' | 'stones'
  | 'city-container' | 'city-planter' | 'city-bench' | 'city-festival'

/** Draw centered artwork into a cached atlas cell spanning -50 to +50. */
export function drawZoneArt(ctx: CanvasRenderingContext2D, feature: ZoneArtFeature, variant: number, frame: number, night: boolean): void {
  ctx.save()
  switch (feature) {
    case 'reeds': drawZoneReeds(ctx, variant, night); break
    case 'lilies': drawZoneLilies(ctx, variant, night); break
    case 'stones': drawZoneStones(ctx, variant, night); break
    case 'crowd': drawZoneCrowd(ctx, variant, frame, night); break
    case 'city-container': drawCityContainer(ctx, variant, night); break
    case 'city-planter': drawCityPlanter(ctx, variant, night); break
    case 'city-bench': drawCityBench(ctx, variant, night); break
    case 'city-festival': drawCityFestival(ctx, variant, night); break
  }
  ctx.restore()
}
