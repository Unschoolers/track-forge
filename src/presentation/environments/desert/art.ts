import { drawResortRoof } from './resortRoofs'
import { desertSheet } from '../sceneryBitmapArt'
import { DESERT_FEATURES, type DesertFeature } from './catalog'
import { desertHabitat } from './habitat'
import { drawDesertLotRelief, drawDesertLotRoof, drawDesertLotWalls } from './lotRelief'
import { lightOutpost, lightOutpostRoof } from './outpostLighting'
import { resortIllumination, resortPlaza } from './lights'
import { DESERT_SHEETS, paintOutpost } from './sheets'

type Context = CanvasRenderingContext2D
const CELL = DESERT_SHEETS.strip.cell
const STRIDE = 4
const BLUE = 2
const ALPHA = 3
const DUSK = { r: .37, g: .45, b: .68, haze: 14 }
const OUTPOST = { r: .51, g: .56, b: .75, haze: 11 }
const SIGN = { min: 182, range: 42 }
const POOL = { g: 120, blue: 32, range: 66 }
const LAMP = { r: 195, g: 157, warm: 46, range: 43 }
export const RESORT_CELL = { width: 86, left: -43, top: -46 }
export const LOT_CELL = { width: 100, left: -50, top: -50 }
const NIGHT_BULB = { red: 1.18, green: .87, blue: .5 }
const WATER_LIGHT = { red: .09, green: 1.08, blue: 1.42 }
let scratch: Context | undefined

function surface(): Context {
  if (scratch) return scratch
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = CELL
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Desert stamps require a 2D canvas')
  scratch = ctx
  return ctx
}

// Keep dark areas cool while the turquoise pools and tungsten fixtures retain emission.
function nightExposure(data: Uint8ClampedArray, resort: boolean): void {
  const shade = resort ? DUSK : OUTPOST
  for (let i = 0; i < data.length; i += STRIDE) {
    if (!data[i + ALPHA]) continue
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + BLUE] ?? 0
    const pool = resort && b > r + POOL.blue && g > POOL.g
    const emission = pool ? (b - r) / POOL.range : Math.min(r - LAMP.r, g - LAMP.g, r - b - LAMP.warm) / LAMP.range
    const lettering = resort ? 0 : (Math.min(r, g, b) - SIGN.min) / SIGN.range
    const light = Math.min(1, Math.max(0, emission, lettering))
    const source = pool ? WATER_LIGHT : NIGHT_BULB
    data[i] = r * (shade.r + light * source.red)
    data[i + 1] = g * (shade.g + light * source.green)
    data[i + BLUE] = b * (shade.b + light * source.blue) + shade.haze
  }
}

function cutout(feature: DesertFeature, variant: number, finish: number, night: boolean) {
  const { sheet, offset } = DESERT_FEATURES[feature]
  const { columns } = DESERT_SHEETS[sheet]
  const index = offset + variant
  const ctx = surface()
  ctx.clearRect(0, 0, CELL, CELL)
  ctx.drawImage(desertSheet(sheet), index % columns * CELL, Math.floor(index / columns) * CELL, CELL, CELL, 0, 0, CELL, CELL)
  if (sheet === 'outposts' || (sheet === 'strip' && night)) {
    const image = ctx.getImageData(0, 0, CELL, CELL)
    if (sheet === 'outposts') paintOutpost(image.data, finish)
    if (night) nightExposure(image.data, sheet === 'strip')
    ctx.putImageData(image, 0, 0)
  }
  return ctx.canvas
}

interface Subject {
  readonly feature: DesertFeature
  readonly variant: number
  readonly finish?: number
}

function cellSpace(ctx: Context, feature: DesertFeature): void {
  const { left, top, width } = feature === 'casino' ? RESORT_CELL : LOT_CELL
  ctx.translate(left, top)
  ctx.scale(width / CELL, width / CELL)
}

export function drawDesertArt(ctx: Context, feature: DesertFeature, variant: number, finish: number, night: boolean): void {
  drawDesertFoundation(ctx, { feature, variant, finish }, night, false)
}

function paintFootprint(ctx: Context, feature: DesertFeature, image: HTMLCanvasElement, night: boolean): void {
  const { left, top, width } = feature === 'casino' ? RESORT_CELL : LOT_CELL
  ctx.save()
  ctx.shadowColor = night ? '#080d20df' : '#32180e9c'
  ctx.shadowBlur = 5
  ctx.shadowOffsetY = 3
  ctx.drawImage(image, left, top, width, width)
  ctx.restore()
}

export function drawDesertFoundation(ctx: Context, subject: Subject, night: boolean, split: boolean): void {
  const { feature, variant, finish = 0 } = subject
  const image = cutout(feature, variant, finish, night)
  if (feature === 'mesa' || feature === 'palm') {
    desertHabitat(ctx, feature, variant, night, { image, layer: split ? 'base' : 'full' })
    return
  }
  if (feature === 'casino') resortPlaza(ctx, variant, night)
  paintFootprint(ctx, feature, image, night)
  ctx.save()
  cellSpace(ctx, feature)
  if (feature === 'casino') {
    if (!split) drawResortRoof(ctx, variant, night)
  } else if (split) drawDesertLotWalls(ctx, feature, variant, night)
  else drawDesertLotRelief(ctx, feature, variant, night, image)
  ctx.restore()
  if (feature === 'casino') resortIllumination(ctx, variant, night)
  else if (night) lightOutpost(ctx, feature, variant, split)
}

/** Only the raised surfaces are sampled by the moving sprite. The original
 * stamps remain complete in the editor, flyover and still races. */
export function drawDesertTop(ctx: Context, { feature, variant, finish = 0 }: Subject, night: boolean): void {
  if (feature === 'mesa' || feature === 'palm') {
    desertHabitat(ctx, feature, variant, night, { image: cutout(feature, variant, finish, night), layer: 'top' })
    return
  }
  ctx.save()
  cellSpace(ctx, feature)
  if (feature === 'casino') drawResortRoof(ctx, variant, night)
  else drawDesertLotRoof(ctx, feature, variant, night, cutout(feature, variant, finish, night))
  ctx.restore()
  if (night && feature === 'roadhouse') lightOutpostRoof(ctx, variant)
}
