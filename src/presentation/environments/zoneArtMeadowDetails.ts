import { raisedCutout } from './raisedCutout'
import { TAU } from '@/domain/config'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import { fillArtPolygon, strokeArtPath } from './zoneArtGeometry'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

const ORIGIN = { x: 0, y: 0 }
const LOG_SHAPE = [
  { x: -45, y: -7 }, { x: -39, y: -15 }, { x: -24, y: -14 }, { x: 8, y: -10 }, { x: 23, y: -12 },
  { x: 33, y: -23 }, { x: 39, y: -20 }, { x: 32, y: -7 }, { x: 44, y: -4 }, { x: 48, y: 6 },
  { x: 41, y: 14 }, { x: 17, y: 13 }, { x: 0, y: 18 }, { x: -9, y: 30 }, { x: -16, y: 26 },
  { x: -11, y: 16 }, { x: -43, y: 11 },
]
const ROCK_EDGE = [
  { x: -48, y: 2 }, { x: -36, y: -23 }, { x: -14, y: -36 }, { x: 15, y: -34 },
  { x: 37, y: -22 }, { x: 47, y: 0 }, { x: 32, y: 24 }, { x: 3, y: 35 }, { x: -27, y: 28 },
]
const ROCK_SURFACE = [
  { x: -43, y: -1 }, { x: -35, y: -20 }, { x: -13, y: -34 }, { x: 16, y: -31 },
  { x: 39, y: -17 }, { x: 29, y: 12 }, { x: 10, y: 24 }, { x: -22, y: 20 },
]
const STONE_COLORS = ['#88907e', '#95877b', '#81929a', '#818776'] as const
const PAIR = 2
const LOG = {
  rise: 8, shadow: { rx: 55, ry: 33 }, shadowOpacity: .63, variantTaper: .045,
  relief: { ...ORIGIN, rx: 35, ry: 18 },
}
const LOG_GRAIN = {
  seed: 0x897a, count: 17, x: -35, y: -8, spreadX: 61, spreadY: 19,
  bendX: 5, bendY: .7, endX: 10, endY: -1, endJitter: 6, width: .85, widthJitter: 1.35,
}
const LOG_LICHEN = { count: 14, x: -22, y: -9, spreadX: 48, spreadY: 8, radius: 1.5, radiusJitter: 4, flatten: .54 }
const CUT_END_RINGS = [
  { x: -43, y: 1, rx: 6.4, ry: 10, color: '#aa8b67' },
  { x: -44, y: 1.5, rx: 3.4, ry: 6, color: '#765b45' },
  { x: -44.5, y: 2, rx: 1.5, ry: 3.8, color: '#bc9c79' },
]
const ROCK_VEINS = {
  x: -8, y: -5, spreadX: 15, spreadY: 9,
  deepWidth: 2.1, paleWidth: 1.2,
  inlet: { x: -34, y: -20 }, bend: { x: -19, y: -13 }, outlet: { x: 12, y: 12 }, tip: { x: 23, y: 18 },
  seamBend: { x: 16, y: -17 }, seamTip: { x: 27, y: -17 },
}
const ROCK_MOSS = { count: 32, x: -28, y: -21, spreadX: 51, spreadY: 31, radius: .9, radiusJitter: 2.6, flatten: .67, darkEvery: 3 }
const HALF_RISE = .5
const BOULDER = {
  seed: 0x7a51, rise: 12, shadow: { rx: 57, ry: 48 }, shadowOpacity: .61,
  variantCenter: 1.5, turnPerVariant: .23, aspectPerVariant: .045, relief: { ...ORIGIN, rx: 42, ry: 32 },
}
const SCREE = { count: 16, bedRadius: 39, bedJitter: 21, bedFlatten: .78, radius: 1.4, radiusJitter: 3.5, flatten: .68 }

function logGrain(ctx: CanvasRenderingContext2D, variant: number, dark: boolean, night: boolean): void {
  const rand = createGroundTileRandom(variant, LOG_GRAIN.seed)
  for (let i = 0; i < LOG_GRAIN.count; i++) {
    const y = LOG_GRAIN.y + rand() * LOG_GRAIN.spreadY
    const x = LOG_GRAIN.x + rand() * LOG_GRAIN.spreadX
    const color = i % PAIR ? '#46382e' : '#a58562'
    const grain = [
      { x, y }, { x: x + LOG_GRAIN.bendX, y: y + LOG_GRAIN.bendY },
      { x: x + LOG_GRAIN.endX + rand() * LOG_GRAIN.endJitter, y: y + LOG_GRAIN.endY },
    ]
    strokeArtPath(ctx, grain, flatArtColor(color, night), LOG_GRAIN.width + rand() * LOG_GRAIN.widthJitter)
  }
  for (let i = 0; i < LOG_LICHEN.count; i++) {
    const x = LOG_LICHEN.x + rand() * LOG_LICHEN.spreadX
    const y = LOG_LICHEN.y + rand() * LOG_LICHEN.spreadY
    const size = LOG_LICHEN.radius + rand() * LOG_LICHEN.radiusJitter
    fillArtEllipse(ctx, { x, y, rx: size, ry: size * LOG_LICHEN.flatten }, flatArtColor(dark ? '#597267' : '#869351', night))
  }
}

export function drawZoneLog(ctx: CanvasRenderingContext2D, item: { readonly kind: ZoneKind; readonly variant: number }, night: boolean, rotation: number): void {
  const dark = item.kind === 'dark-forest'
  const shadow = projectSunShadow(ORIGIN, LOG.rise)
  softArtShadow(ctx, { ...shadow, ...LOG.shadow }, night, LOG.shadowOpacity)
  ctx.rotate(rotation)
  const roll = item.variant % PAIR ? -1 : 1
  ctx.scale(roll, 1 - item.variant * LOG.variantTaper)
  const relief = reliefFill(ctx, LOG.relief, { albedo: dark ? '#605647' : '#816047', finish: 'stone' }, night)
  fillArtPolygon(ctx, LOG_SHAPE, relief)
  logGrain(ctx, item.variant, dark, night)
  for (const ring of CUT_END_RINGS) fillArtEllipse(ctx, ring, flatArtColor(ring.color, night))
}

function rockVeins(ctx: CanvasRenderingContext2D, random: () => number, night: boolean): void {
  const { x, y, spreadX, spreadY, inlet, bend, outlet, tip, seamBend, seamTip, deepWidth, paleWidth } = ROCK_VEINS
  const center = { x: x + random() * spreadX, y: y + random() * spreadY }
  strokeArtPath(ctx, [inlet, bend, center, outlet, tip], flatArtColor('#68736a', night), deepWidth)
  strokeArtPath(ctx, [center, seamBend, seamTip], flatArtColor('#a5a89a', night), paleWidth)
  for (let i = 0; i < ROCK_MOSS.count; i++) {
    const x = ROCK_MOSS.x + random() * ROCK_MOSS.spreadX
    const y = ROCK_MOSS.y + random() * ROCK_MOSS.spreadY
    const size = ROCK_MOSS.radius + random() * ROCK_MOSS.radiusJitter
    const color = i % ROCK_MOSS.darkEvery ? '#a0ad80' : '#63794d'
    fillArtEllipse(ctx, { x, y, rx: size, ry: size * ROCK_MOSS.flatten }, flatArtColor(color, night))
  }
}

export function drawZoneBoulder(ctx: CanvasRenderingContext2D, variant: number, night: boolean, rotation: number): void {
  const random = createGroundTileRandom(variant, BOULDER.seed)
  const shadow = projectSunShadow(ORIGIN, BOULDER.rise)
  softArtShadow(ctx, { ...shadow, ...BOULDER.shadow }, night, BOULDER.shadowOpacity)
  for (let i = 0; i < SCREE.count; i++) {
    const angle = random() * TAU
    const radius = SCREE.bedRadius + random() * SCREE.bedJitter
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius * SCREE.bedFlatten
    const size = SCREE.radius + random() * SCREE.radiusJitter
    const stone = { x, y, rx: size, ry: size * SCREE.flatten }
    fillArtEllipse(ctx, stone, reliefFill(ctx, stone, { albedo: '#9b9481', finish: 'stone' }, night))
  }
  ctx.rotate(rotation + (variant - BOULDER.variantCenter) * BOULDER.turnPerVariant)
  ctx.scale(1 - variant * BOULDER.aspectPerVariant, 1 + variant * BOULDER.aspectPerVariant)
  const albedo = STONE_COLORS[variant] ?? STONE_COLORS[0]
  fillArtPolygon(ctx, ROCK_EDGE, flatArtColor('#515c52', night))
  const paint = reliefFill(ctx, BOULDER.relief, { albedo, finish: 'stone' }, night)
  raisedCutout(ctx, BOULDER.rise * HALF_RISE, night, () => fillArtPolygon(ctx, ROCK_SURFACE, paint))
  rockVeins(ctx, random, night)
}
