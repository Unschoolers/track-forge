import { TAU } from '@/domain/config'
import { drawBunting, drawCheeringFans } from '../zoneArtCrowd'
import { drawLilyPads, drawReedTops } from '../zoneArtWetland'
import { drawHabitatTop } from '../meadowHabitatArt'
import type { ZoneItem } from '../zoneItem'
import { ZONE_ANIMATION_FRAMES } from '../zoneMotion'
import { drawCrownTips, drawLeafCrown } from './woodlandCrown'
import { cottageWings, drawCottageTop } from './villageArt'
import { drawMarketTop } from './marketArt'
import { drawBarnTop, FARM_PLANS } from './farmsteadArt'
import { drawOrchardTop } from './orchardArt'
import { drawGrazingCow } from './pastureArt'
import { drawChimney, drawFirefly, drawFlier, drawMill, SMOKE_POSES } from './meadowDetails'

export type MeadowMotion = 'wind' | 'reeds' | 'drift' | 'mill' | 'glow' | 'glide' | 'hover' | 'bunting' | 'graze' | 'crowd' | 'smoke'
export interface Panel {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly lift: number
  readonly motion?: MeadowMotion
}
export interface Drawing extends Panel {
  readonly key: string
  readonly density: number
  readonly poses?: number
  readonly paint: (ctx: CanvasRenderingContext2D, pose: number) => void
}
interface Block { x: number; y: number; width: number; height: number }
interface Plans { panels: Drawing[]; blocks?: readonly Block[] }
type Painter = (item: ZoneItem, night: boolean, key: string) => Plans
const HALF = .5
const QUARTER = .25
const MARGIN = 8
const ROOF = { cottage: 10, barn: 13 }
const LIFT = { fir: 22, birch: 15, oak: 18, cliff: 9 }
// Day/night silhouette unions including the sunward trim and the shadow.
// Keep the pivot at the planting point when cutting empty texels away.
const FOREST = {
  pine: { x: 4, y: 3, w: 108, h: 108 },
  birch: { x: 3, y: 2, w: 106, h: 106 },
  tree: { x: 0, y: -10, w: 104, h: 104 },
}
const DARK = {
  pine: { x: 0, y: -1, w: 108, h: 108 },
  birch: { x: -5, y: 0, w: 106, h: 106 },
  tree: { x: 0, y: -1, w: 108, h: 108 },
}
const HALO = { w: 21, h: 21, lift: 14, density: 2, key: 'glow', motion: 'glow' } as const
const GLOW_SPACING = 2
const ORCHARD = { x: 33, y: 16 }
function halo(x: number, y: number): Drawing {
  return { ...HALO, x, y, paint(ctx) {
    ctx.translate(x, y)
    drawFirefly(ctx)
  } }
}
const ORBIT = { x: -23, y: 26 }
const CROWN = { x: 8, y: 7, w: 120, h: 120, lift: 15, motion: 'wind', density: 1.5 } as const

function forest({ kind, feature, variant }: ZoneItem, night: boolean, key: string): Plans {
  if (feature !== 'pine' && feature !== 'birch' && feature !== 'tree') throw new Error('Unknown forest crown')
  const lift = feature === 'pine' ? LIFT.fir : feature === 'tree' ? LIFT.oak : LIFT.birch
  const panels: Drawing[] = [{
    ...(kind === 'dark-forest' ? DARK : FOREST)[feature], key, lift, density: 1.5, motion: 'wind',
    paint(ctx) {
      if (kind === 'dark-forest') drawCrownTips(ctx, feature, variant, night, 0)
      else if (feature === 'tree') drawLeafCrown(ctx, variant, night, 1, 0)
      else drawHabitatTop(ctx, feature, variant, night)
    },
  }]
  if (night && variant % GLOW_SPACING === 0) panels.push(halo(ORBIT.x, ORBIT.y))
  return { panels }
}

function flight(water: boolean, night: boolean): Drawing {
  const size = water ? { w: 18, h: 14, lift: 13 } : { w: 31, h: 24, lift: 25 }
  return {
    ...size, x: 0, y: 0, density: 3, key: water ? 'damselfly' : 'kestrel',
    motion: water ? 'hover' : 'glide', poses: ZONE_ANIMATION_FRAMES,
    paint(ctx, pose) {
      ctx.scale(size.w / FLIGHT.width, size.w / FLIGHT.width)
      drawFlier(ctx, water, night, pose)
    },
  }
}
const FLIGHT = { width: 31 }

export function hasMeadowFlier(item: ZoneItem): boolean {
  return (item.feature === 'outcrop' && item.variant === 0) || (item.feature === 'lilies' && item.variant === 1)
}

function cliffs(item: ZoneItem, night: boolean, key: string): Plans {
  const { variant } = item
  const panels: Drawing[] = [{
    key, x: 3, y: 2, w: 112, h: 88, lift: LIFT.cliff, density: 1.5,
    paint: ctx => drawHabitatTop(ctx, 'outcrop', variant, night),
  }]
  if (hasMeadowFlier(item)) panels.push(flight(false, night))
  return { panels }
}

function marsh(item: ZoneItem, night: boolean, key: string): Plans {
  const { variant, feature } = item
  const reeds = feature === 'reeds'
  const paint = reeds ? drawReedTops : drawLilyPads
  const panels: Drawing[] = [{
    key, x: 0, y: 0, w: 86, h: reeds ? MARSH.reeds : MARSH.lilies, lift: reeds ? MARSH.tips : MARSH.bloom, density: 1,
    motion: reeds ? 'reeds' : 'drift', paint: ctx => paint(ctx, variant, night),
  }]
  if (hasMeadowFlier(item)) panels.push(flight(true, night))
  return { panels }
}
const MARSH = { tips: 7, bloom: 2, reeds: 62, lilies: 78 }

function orchard({ variant }: ZoneItem, night: boolean, key: string): Plans {
  const panels: Drawing[] = [{ ...CROWN, key, paint: ctx => drawOrchardTop(ctx, variant, night) }]
  if (night) panels.push(halo(ORCHARD.x, ORCHARD.y))
  return { panels }
}

function farm({ variant }: ZoneItem, night: boolean, key: string): Plans {
  const { roof, silo } = FARM_PLANS[variant] ?? FARM_PLANS[0]
  return { blocks: [roof], panels: [
    {
      key, x: roof.x + roof.width * HALF, y: roof.y + roof.height * HALF,
      w: roof.width + MARGIN, h: roof.height + MARGIN, lift: ROOF.barn, density: 2,
      paint: ctx => drawBarnTop(ctx, variant, night),
    },
    { ...silo, key: 'sails', w: 40, h: 40, lift: 6, density: 3, motion: 'mill',
      paint(ctx) {
        ctx.translate(silo.x, silo.y)
        drawMill(ctx, night)
      },
    },
  ] }
}

function cottage({ variant, finish = 0 }: ZoneItem, night: boolean, key: string): Plans {
  const blocks = cottageWings(variant)
  const l = Math.min(...blocks.map(r => r.x)), t = Math.min(...blocks.map(r => r.y))
  const r = Math.max(...blocks.map(r => r.x + r.width)), b = Math.max(...blocks.map(r => r.y + r.height))
  const panels: Drawing[] = [{
    x: (l + r) * HALF + CAST.x, y: (b + t) * HALF + CAST.y, w: Math.ceil(r - l) + MARGIN + MARGIN, h: Math.ceil(b - t) + MARGIN + MARGIN,
    lift: ROOF.cottage, density: 2, key, paint: ctx => drawCottageTop(ctx, variant, finish, night),
  }]
  const wing = blocks[0]
  if (wing && variant % FLUE_SPACING === 0) panels.push(chimney(wing, night))
  return { blocks, panels }
}

const CAST = { x: 3, y: 1 }
const FLUE_SPACING = 2
const VENT = { x: .26, y: .32, left: 6, above: 10 }
function chimney(wing: Block, night: boolean): Drawing {
  const x = wing.x + wing.width * VENT.x, y = wing.y + wing.height * VENT.y
  return {
    key: 'chimney', x: x + VENT.left, y: y - VENT.above, w: 28, h: 36,
    lift: ROOF.cottage, density: 2, motion: 'smoke', poses: SMOKE_POSES,
    paint(ctx, pose) {
      ctx.translate(x, y)
      drawChimney(ctx, pose, night)
    },
  }
}

function market({ variant }: ZoneItem, night: boolean, key: string): Plans {
  return { panels: [{
    x: 0, y: 0, w: 100, h: 104, lift: 6, density: 1.5, key, motion: 'bunting',
    paint: ctx => drawMarketTop(ctx, variant, night),
  }] }
}

function bystanders({ variant }: ZoneItem, night: boolean, key: string): Plans {
  return { panels: [
    { key, x: 2, y: 2, w: 100, h: 82, lift: 4.5, density: 1.5, motion: 'crowd', poses: ZONE_ANIMATION_FRAMES,
      paint: (ctx, pose) => drawCheeringFans(ctx, variant, pose, night) },
    { key: `${key}:flags`, x: 0, y: -30, w: 100, h: 18, lift: 2.5, density: 2, motion: 'bunting',
      paint: ctx => drawBunting(ctx, variant, night) },
  ] }
}

function cattle({ variant }: ZoneItem, night: boolean, key: string): Plans {
  return { panels: [{
    key, x: -4, y: 3, w: 110, h: 66, lift: 3.4, motion: 'graze', density: 1, poses: ZONE_ANIMATION_FRAMES,
    paint: (ctx, pose) => drawGrazingCow(ctx, variant, night, pose),
  }] }
}

const DRAW: Partial<Record<ZoneItem['feature'], Painter>> = {
  pine: forest, birch: forest, tree: forest, outcrop: cliffs, reeds: marsh, lilies: marsh, 'fruit-tree': orchard,
  farmstead: farm, cottage, market, cow: cattle, crowd: bystanders,
}

export function meadowKey({ feature, kind, variant, finish }: ZoneItem): string {
  const tint = feature === 'cottage' ? finish ?? 0 : Number(kind === 'dark-forest')
  return `${feature}:${variant}:${tint}`
}

export function meadowPanels(item: ZoneItem, night: boolean) {
  const painter = DRAW[item.feature]
  if (!painter) throw new Error('Unknown Meadow upper layer')
  return painter(item, night, meadowKey(item))
}

export function orchardAngle(item: ZoneItem): number {
  return item.feature === 'fruit-tree' ? (item.finish ?? 0) * TAU * QUARTER : 0
}
