import type { Vector2 } from '@/domain/model'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { createGroundTileRandom } from '../groundTexture'
import { fillArtEllipse } from '../zoneArtMaterials'
import { propSpriteKind } from '../sceneryBitmapArt'
import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { meadowLight, plant } from './planting'

export const MEADOW_VERGES = {
  pasture: ['#a3ae5d42', '#66875336'],
  orchard: ['#6087334a', '#174b4740'],
  'small-town': ['#bc9a69ba', '#74645585'],
} as const
type Field = keyof typeof MEADOW_VERGES
type Context = CanvasRenderingContext2D
type Band = (inner: number, outer: number, color: string) => void
interface Verge { readonly at: number; readonly end: number; readonly point: Vector2 }
const PATH = { grass: 4, shoulder: 9, path: 21, outer: 25, rut: 14, wear: 1.2, grit: 4, spread: 15 }
const RAIL = { pitch: 20, span: 9, timber: 12, edge: 14.5, shadow: 17, post: 2.25, inset: 1.3, glow: 14 }
const BORDER = { pitch: 11, leaf: 15, growth: 7, shadow: 8, petals: 3, spread: 10, break: 13, seed: 0x729fc, fly: 7, glow: 9 }
const HALF = .5

export function isMeadowVerge(kind: ZoneKind): kind is Field {
  return Object.hasOwn(MEADOW_VERGES, kind)
}

function hedge(ctx: Context, { point, at, end }: Verge, night: boolean): void {
  const index = Math.floor(at / BORDER.pitch)
  if (index === Math.floor(end / BORDER.pitch)) return
  if (index % BORDER.break === 0) return
  const random = createGroundTileRandom(index, BORDER.seed)
  const x = point.x, y = point.y
  fillArtEllipse(ctx, { x: x + 1, y: y + 1, rx: BORDER.shadow, ry: BORDER.shadow }, '#131d1580')
  const shrub = propSpriteKind('grass-shrub', SCENERY_VARIANTS[index % SCENERY_VARIANTS.length] ?? 1)
  plant(ctx, shrub, night, [x, y, BORDER.leaf + random() * BORDER.growth])
  for (let i = 0; i < BORDER.petals; i++) {
    const dx = (random() - HALF) * BORDER.spread, dy = (random() - HALF) * BORDER.spread
    fillArtEllipse(ctx, { x: x + dx, y: y + dy, rx: 1, ry: 1 }, night ? '#a4b981' : '#fff2bd')
  }
  if (night && index % BORDER.fly === 0) meadowLight(ctx, x, y, BORDER.glow, false)
}

function fence(ctx: Context, band: Band, { point, at, end }: Verge, night: boolean): void {
  const index = Math.floor(at / RAIL.pitch)
  const gap = index % RAIL.span
  if (!gap) return
  band(RAIL.timber, RAIL.shadow, '#17181065')
  band(RAIL.timber, RAIL.edge, night ? '#554f43' : '#855237')
  band(RAIL.timber, RAIL.timber + 1, night ? '#9b9576' : '#e1bc76')
  if (index === Math.floor(end / RAIL.pitch)) return
  const { x, y } = point
  const { post, inset } = RAIL
  ctx.fillStyle = night ? '#302b2d' : '#60412d'
  ctx.fillRect(x - post, y - post, post + post, post + post)
  ctx.fillStyle = night ? '#94816c' : '#dfb675'
  ctx.fillRect(x - inset, y - inset, inset + inset, inset + inset)
  if (night && gap === RAIL.span - 1) meadowLight(ctx, x, y, RAIL.glow, true)
}

/** Stay inside the shared 32-unit land clip and draw beneath every lane. */
export function paintMeadowVerge(ctx: Context, band: Band, kind: Field, verge: Verge, night: boolean): void {
  const base = MEADOW_VERGES[kind][night ? 1 : 0]
  if (kind === 'small-town') {
    band(PATH.grass, PATH.outer, night ? '#4b433b45' : '#a4845350')
    band(PATH.shoulder, PATH.path, base)
    const wear = night ? '#95816536' : '#f2d79d63'
    band(PATH.rut, PATH.rut + PATH.wear, wear)
    const random = createGroundTileRandom(Math.floor(verge.at), BORDER.seed)
    for (let i = 0; i < PATH.grit; i++) {
      const radius = HALF + random()
      const x = verge.point.x + (random() - HALF) * PATH.spread
      const y = verge.point.y + (random() - HALF) * PATH.spread
      fillArtEllipse(ctx, { x, y, rx: radius, ry: radius * HALF }, random() > HALF ? wear : '#49342952')
    }
    return
  }
  band(PATH.grass, PATH.path, base)
  if (kind === 'pasture') fence(ctx, band, verge, night)
  else hedge(ctx, verge, night)
}
