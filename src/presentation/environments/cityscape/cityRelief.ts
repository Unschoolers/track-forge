import { paintDistrict } from '../districtArt'
import { districtRoof } from '../districtSheet'
import { drawBerths, drawPierLights } from '../marinaArt'
import { drawParkTips } from '../meadow/woodlandCrown'
import { drawCityPad, drawCityTop } from '../zoneArtCity'
import type { ZoneItem } from '../zoneItem'
import { drawDistrictDetails } from './districtDetails'

type Context = CanvasRenderingContext2D
const HEIGHT = { house: .52, freight: .34 }
const TOPS = {
  tree: { x: 0, y: 0, span: 76, lift: 8 },
  'city-marina': { x: 0, y: 10, span: 74, lift: 1.5 },
  'city-bench': { x: 0, y: 0, span: 104, lift: 3 },
  'city-festival': { x: 0, y: 0, span: 112, lift: 7 },
}
const TRIM = 12

/** City tents use a distinct feature even though crowds share the Fans brush. */
export function hasCityLayer({ feature, kind }: ZoneItem): boolean {
  if (feature === 'tree') return kind === 'city-park'
  return feature === 'old-town-block' || feature === 'freight-block' ||
    feature === 'city-bench' || feature === 'city-festival' || feature === 'city-marina'
}

export function cityLayerKey({ feature, variant, finish = 0 }: ZoneItem): string {
  const painted = feature === 'old-town-block' || feature === 'city-bench' || feature === 'city-festival'
  return `${feature}:${variant}:${painted ? finish : 0}`
}

export function cityLayerFrame({ feature, variant }: ZoneItem) {
  switch (feature) {
    case 'old-town-block': case 'freight-block': {
      const { x, y, side, height } = districtRoof(feature, variant)
      const rise = feature === 'old-town-block' ? HEIGHT.house : HEIGHT.freight
      return { x, y, span: side + TRIM, lift: height * rise }
    }
    case 'city-marina': case 'city-bench': case 'city-festival': case 'tree': return TOPS[feature]
    default: throw new Error('Missing Cityscape layer dimensions')
  }
}

export function paintCityBase(ctx: Context, { feature, variant, finish = 0 }: ZoneItem, night: boolean): void {
  switch (feature) {
    case 'old-town-block': case 'freight-block': paintDistrict(ctx, feature, variant, { night, finish, layer: 'ground' }); break
    case 'city-bench': case 'city-festival': drawCityPad(ctx, feature, variant, night); break
    case 'city-marina': drawBerths(ctx, variant, night); break
    default: throw new Error('Missing Cityscape foundation')
  }
}

export function paintCityLayer(ctx: Context, { feature, variant, finish = 0 }: ZoneItem, night: boolean): void {
  switch (feature) {
    case 'old-town-block': case 'freight-block':
      drawDistrictDetails(ctx, feature, districtRoof(feature, variant), { finish, night, layer: 'raised' })
      break
    case 'city-bench': case 'city-festival': drawCityTop(ctx, feature, variant, night, finish); break
    case 'city-marina': drawPierLights(ctx, variant, night); break
    case 'tree': drawParkTips(ctx, variant, night); break
    default: throw new Error('Missing Cityscape upper layer')
  }
}
