import { isRoomLandmark, ROOM_LANDMARKS, type RoomLandmark } from './kidsRoom/landmarks'
import { drawPasture } from './meadow/pastureArt'
import { drawFruitTree } from './meadow/orchardArt'
import { drawMarket } from './meadow/marketArt'
import { drawFarmstead } from './meadow/farmsteadArt'
import { drawHedgerow } from './meadow/planting'
import { drawCottage } from './meadow/villageArt'
import type { MeadowFieldFeature } from './zoneItem'
import { rallyVerge } from './desert/forecourt'
import { drawDesertArt } from './desert/art'
import { type DesertFeature, isDesertFeature } from './desert/catalog'
import type { HabitatFeature } from './meadowHabitat'
import { drawMarina } from './marinaArt'
import { drawHabitat } from './meadowHabitatArt'
import { drawDistrict } from './districtArt'
import type { DistrictFeature } from './districtSheet'
import { drawCityDetail } from './zoneArtCity'
import { drawZoneCrowd } from './zoneArtCrowd'
import { drawZoneLilies, drawZoneReeds, drawZoneStones } from './zoneArtWetland'

export type ZoneArtFeature = RoomLandmark | MeadowFieldFeature | DesertFeature | HabitatFeature | 'reeds' | 'lilies' | 'crowd' | 'stones'
  | DistrictFeature | 'city-bench' | 'city-festival' | 'city-marina'

interface ZoneArtwork {
  readonly feature: ZoneArtFeature
  readonly variant: number
  readonly finish?: number
  readonly rally?: true
}

function drawSpectators(ctx: CanvasRenderingContext2D, variant: number, frame: number, night: boolean, rally?: true): void {
  if (rally) rallyVerge(ctx, variant, night)
  drawZoneCrowd(ctx, variant, frame, night)
}

/** Draw centered artwork into a cached atlas cell spanning -50 to +50. */
export function drawZoneArt(ctx: CanvasRenderingContext2D, { feature, variant, finish = 0, rally }: ZoneArtwork, frame: number, night: boolean): void {
  ctx.save()
  switch (feature) {
    case 'reeds': drawZoneReeds(ctx, variant, night); break
    case 'lilies': drawZoneLilies(ctx, variant, night); break
    case 'stones': drawZoneStones(ctx, variant, night); break
    case 'crowd': drawSpectators(ctx, variant, frame, night, rally); break
    case 'old-town-block': case 'downtown-block': case 'freight-block': drawDistrict(ctx, feature, variant, night, finish); break
    case 'city-marina': drawMarina(ctx, variant, night); break
    case 'city-bench': case 'city-festival': drawCityDetail(ctx, feature, variant, night, finish); break
    default: drawRegionalArt(ctx, feature, variant, finish, night)
  }
  ctx.restore()
}

function drawRegionalArt(ctx: CanvasRenderingContext2D, feature: RoomLandmark | DesertFeature | HabitatFeature | MeadowFieldFeature, variant: number, finish: number, night: boolean): void {
  if (isRoomLandmark(feature)) ROOM_LANDMARKS[feature](ctx, variant, night)
  else if (feature === 'cow' || feature === 'hay-bale') drawPasture(ctx, feature, variant, night)
  else if (feature === 'farmstead') drawFarmstead(ctx, variant, night)
  else if (feature === 'market') drawMarket(ctx, variant, night)
  else if (feature === 'hedgerow') drawHedgerow(ctx, variant, night)
  else if (feature === 'fruit-tree') drawFruitTree(ctx, variant, finish, night)
  else if (feature === 'cottage') drawCottage(ctx, variant, finish, night)
  else if (isDesertFeature(feature)) drawDesertArt(ctx, feature, variant, finish, night)
  else drawHabitat(ctx, feature, variant, night)
}
