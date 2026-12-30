import { drawFanRail } from '../zoneArtCrowd'
import { drawReedBed, drawLilyRipples } from '../zoneArtWetland'
import type { ZoneItem } from '../zoneItem'
import { drawHabitat } from '../meadowHabitatArt'
import { drawOakBase, drawForestFloor } from './woodlandCrown'
import { drawRushBed } from './planting'
import { drawCottage } from './villageArt'
import { drawMarket } from './marketArt'
import { drawFarmstead } from './farmsteadArt'
import { drawOrchardBed } from './orchardArt'
import { drawHooves } from './pastureArt'

type Context = CanvasRenderingContext2D
type Base = (ctx: Context, item: ZoneItem, night: boolean) => void

function forest(ctx: Context, { kind, feature, variant }: ZoneItem, night: boolean): void {
  if (feature !== 'tree' && feature !== 'pine' && feature !== 'birch') throw new Error('Unknown woodland layer')
  if (kind === 'dark-forest') drawForestFloor(ctx, feature, variant, night, 0)
  else if (feature === 'tree') drawOakBase(ctx, variant, night)
  else drawHabitat(ctx, feature, variant, night, true)
}

const BASES: Partial<Record<ZoneItem['feature'], Base>> = {
  tree: forest, pine: forest, birch: forest,
  outcrop: (ctx, item, night) => drawHabitat(ctx, 'outcrop', item.variant, night, true),
  lilies: (ctx, item, night) => drawLilyRipples(ctx, item.variant, night),
  reeds(ctx, item, night) {
    drawRushBed(ctx, item.variant, night)
    drawReedBed(ctx, item.variant, night)
  },
  'fruit-tree': (ctx, item, night) => drawOrchardBed(ctx, item.variant, item.finish ?? 0, night),
  cow: (ctx, item, night) => drawHooves(ctx, item.variant, night),
  farmstead: (ctx, item, night) => drawFarmstead(ctx, item.variant, night, true),
  cottage: (ctx, item, night) => drawCottage(ctx, item.variant, item.finish ?? 0, night, true),
  market: (ctx, item, night) => drawMarket(ctx, item.variant, night, true),
  crowd: (ctx, item, night) => drawFanRail(ctx, item.variant, night),
}

export function hasMeadowLayer(item: ZoneItem): boolean {
  return Object.hasOwn(BASES, item.feature)
}

export function drawMeadowBase(ctx: Context, item: ZoneItem, night: boolean): void {
  const paint = BASES[item.feature]
  if (!paint) throw new Error('Missing Meadow base')
  paint(ctx, item, night)
}
