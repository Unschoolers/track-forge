import type { HabitatFeature } from './meadowHabitat'
import { drawMarina } from './marinaArt'
import { drawHabitat } from './meadowHabitatArt'
import { drawDistrict } from './districtArt'
import type { DistrictFeature } from './districtSheet'
import { drawCityDetail } from './zoneArtCity'
import { drawZoneCrowd } from './zoneArtCrowd'
import { drawZoneLilies, drawZoneReeds, drawZoneStones } from './zoneArtWetland'

export type ZoneArtFeature = HabitatFeature | 'reeds' | 'lilies' | 'crowd' | 'stones'
  | DistrictFeature | 'city-bench' | 'city-festival' | 'city-marina'

interface ZoneArtwork {
  readonly feature: ZoneArtFeature
  readonly variant: number
  readonly finish?: number
}

/** Draw centered artwork into a cached atlas cell spanning -50 to +50. */
export function drawZoneArt(ctx: CanvasRenderingContext2D, { feature, variant, finish = 0 }: ZoneArtwork, frame: number, night: boolean): void {
  ctx.save()
  switch (feature) {
    case 'reeds': drawZoneReeds(ctx, variant, night); break
    case 'lilies': drawZoneLilies(ctx, variant, night); break
    case 'stones': drawZoneStones(ctx, variant, night); break
    case 'crowd': drawZoneCrowd(ctx, variant, frame, night); break
    case 'old-town-block': case 'downtown-block': case 'freight-block': drawDistrict(ctx, feature, variant, night, finish); break
    case 'city-marina': drawMarina(ctx, variant, night); break
    case 'city-bench': case 'city-festival': drawCityDetail(ctx, feature, variant, night, finish); break
    default: drawHabitat(ctx, feature, variant, night)
  }
  ctx.restore()
}
