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

function logGrain(ctx: CanvasRenderingContext2D, variant: number, dark: boolean, night: boolean): void {
  const rand = createGroundTileRandom(variant, 0x897a)
  for (let i = 0; i < 17; i++) {
    const y = -8 + rand() * 19
    const x = -35 + rand() * 61
    const color = i % 2 ? '#46382e' : '#a58562'
    strokeArtPath(ctx, [{ x, y }, { x: x + 5, y: y + .7 }, { x: x + 10 + rand() * 6, y: y - 1 }], flatArtColor(color, night), .85 + rand() * 1.35)
  }
  for (let i = 0; i < 14; i++) {
    const x = -22 + rand() * 48
    const y = -9 + rand() * 8
    const size = 1.5 + rand() * 4
    fillArtEllipse(ctx, { x, y, rx: size, ry: size * .54 }, flatArtColor(dark ? '#597267' : '#869351', night))
  }
}

export function drawZoneLog(ctx: CanvasRenderingContext2D, item: { readonly kind: ZoneKind; readonly variant: number }, night: boolean, rotation: number): void {
  const dark = item.kind === 'dark-forest'
  const shadow = projectSunShadow(ORIGIN, 8)
  softArtShadow(ctx, { ...shadow, rx: 55, ry: 33 }, night, .63)
  ctx.rotate(rotation)
  const roll = item.variant % 2 ? -1 : 1
  ctx.scale(roll, 1 - item.variant * .045)
  const relief = reliefFill(ctx, { ...ORIGIN, rx: 35, ry: 18 }, { albedo: dark ? '#605647' : '#816047', finish: 'stone' }, night)
  fillArtPolygon(ctx, LOG_SHAPE, relief)
  logGrain(ctx, item.variant, dark, night)
  fillArtEllipse(ctx, { x: -43, y: 1, rx: 6.4, ry: 10 }, flatArtColor('#aa8b67', night))
  fillArtEllipse(ctx, { x: -44, y: 1.5, rx: 3.4, ry: 6 }, flatArtColor('#765b45', night))
  fillArtEllipse(ctx, { x: -44.5, y: 2, rx: 1.5, ry: 3.8 }, flatArtColor('#bc9c79', night))
}

function rockVeins(ctx: CanvasRenderingContext2D, random: () => number, night: boolean): void {
  const center = { x: -8 + random() * 15, y: -5 + random() * 9 }
  strokeArtPath(ctx, [{ x: -34, y: -20 }, { x: -19, y: -13 }, center, { x: 12, y: 12 }, { x: 23, y: 18 }], flatArtColor('#68736a', night), 2.1)
  strokeArtPath(ctx, [center, { x: 16, y: -17 }, { x: 27, y: -17 }], flatArtColor('#a5a89a', night), 1.2)
  for (let i = 0; i < 32; i++) {
    const x = -28 + random() * 51
    const y = -21 + random() * 31
    const size = .9 + random() * 2.6
    const color = i % 3 ? '#a0ad80' : '#63794d'
    fillArtEllipse(ctx, { x, y, rx: size, ry: size * .67 }, flatArtColor(color, night))
  }
}

export function drawZoneBoulder(ctx: CanvasRenderingContext2D, variant: number, night: boolean, rotation: number): void {
  const random = createGroundTileRandom(variant, 0x7a51)
  const shadow = projectSunShadow(ORIGIN, 12)
  softArtShadow(ctx, { ...shadow, rx: 57, ry: 48 }, night, .61)
  for (let i = 0; i < 16; i++) {
    const angle = random() * TAU
    const radius = 39 + random() * 21
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius * .78
    const size = 1.4 + random() * 3.5
    const stone = { x, y, rx: size, ry: size * .68 }
    fillArtEllipse(ctx, stone, reliefFill(ctx, stone, { albedo: '#9b9481', finish: 'stone' }, night))
  }
  ctx.rotate(rotation + (variant - 1.5) * .23)
  ctx.scale(1 - variant * .045, 1 + variant * .045)
  const albedo = STONE_COLORS[variant] ?? STONE_COLORS[0]
  fillArtPolygon(ctx, ROCK_EDGE, flatArtColor('#515c52', night))
  fillArtPolygon(ctx, ROCK_SURFACE, reliefFill(ctx, { ...ORIGIN, rx: 42, ry: 32 }, { albedo, finish: 'stone' }, night))
  rockVeins(ctx, random, night)
}
