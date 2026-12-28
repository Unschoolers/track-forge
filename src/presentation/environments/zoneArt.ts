import type { HabitatFeature } from './meadowHabitat'
import { drawHabitat } from './meadowHabitatArt'
import { drawFrontage } from './frontageArt'
import { drawSkyline } from './skylineArt'
import { drawCityBench, drawCityFestival } from './zoneArtCity'
import { drawZoneCrowd } from './zoneArtCrowd'
import { drawZoneLilies, drawZoneReeds, drawZoneStones } from './zoneArtWetland'

export type ZoneArtFeature = HabitatFeature | 'reeds' | 'lilies' | 'crowd' | 'stones'
  | 'old-town-block' | 'downtown-block' | 'freight-block' | 'city-bench' | 'city-festival'

/** Draw centered artwork into a cached atlas cell spanning -50 to +50. */
export function drawZoneArt(ctx: CanvasRenderingContext2D, feature: ZoneArtFeature, variant: number, frame: number, night: boolean): void {
  ctx.save()
  switch (feature) {
    case 'reeds': drawZoneReeds(ctx, variant, night); break
    case 'lilies': drawZoneLilies(ctx, variant, night); break
    case 'stones': drawZoneStones(ctx, variant, night); break
    case 'crowd': drawZoneCrowd(ctx, variant, frame, night); break
    case 'old-town-block': drawFrontage(ctx, variant, night); break
    case 'downtown-block': case 'freight-block': drawSkyline(ctx, feature, variant, night); break
    case 'city-bench': drawCityBench(ctx, variant, night); break
    case 'city-festival': drawCityFestival(ctx, variant, night); break
    default: drawHabitat(ctx, feature, variant, night)
  }
  ctx.restore()
}
