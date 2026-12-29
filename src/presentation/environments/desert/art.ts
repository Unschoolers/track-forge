import { desertSheet } from '../sceneryBitmapArt'
import { DESERT_FEATURES, type DesertFeature } from './catalog'
import { glow, resortIllumination, resortPlaza } from './lights'
import { DESERT_SHEETS, paintOutpost } from './sheets'

type Context = CanvasRenderingContext2D
const CELL = DESERT_SHEETS.strip.cell
const STRIDE = 4
const BLUE = 2
const ALPHA = 3
const DUSK = { r: .37, g: .45, b: .68, haze: 14 }
const POOL = { g: 120, blue: 32, range: 66 }
const LAMP = { r: 195, g: 157, warm: 46, range: 43 }
const ROOF = { width: 86, left: -43, top: -46 }
const LOT = { width: 100, left: -50, top: -50 }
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
  for (let i = 0; i < data.length; i += STRIDE) {
    if (!data[i + ALPHA]) continue
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + BLUE] ?? 0
    const pool = resort && b > r + POOL.blue && g > POOL.g
    const emission = pool ? (b - r) / POOL.range : Math.min(r - LAMP.r, g - LAMP.g, r - b - LAMP.warm) / LAMP.range
    const light = Math.min(1, Math.max(0, emission))
    const source = pool ? WATER_LIGHT : NIGHT_BULB
    data[i] = r * (DUSK.r + light * source.red)
    data[i + 1] = g * (DUSK.g + light * source.green)
    data[i + BLUE] = b * (DUSK.b + light * source.blue) + DUSK.haze
  }
}

function cutout(feature: DesertFeature, variant: number, finish: number, night: boolean) {
  const { sheet, offset } = DESERT_FEATURES[feature]
  const { columns } = DESERT_SHEETS[sheet]
  const index = offset + variant
  const ctx = surface()
  ctx.clearRect(0, 0, CELL, CELL)
  ctx.drawImage(desertSheet(sheet), index % columns * CELL, Math.floor(index / columns) * CELL, CELL, CELL, 0, 0, CELL, CELL)
  if (sheet === 'habitat' && night) {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = 'rgba(8,21,49,.57)'
    ctx.fillRect(0, 0, CELL, CELL)
    ctx.globalCompositeOperation = 'source-over'
  } else if (sheet === 'outposts' || night) {
    const image = ctx.getImageData(0, 0, CELL, CELL)
    if (sheet === 'outposts') paintOutpost(image.data, finish)
    if (night) nightExposure(image.data, sheet === 'strip')
    ctx.putImageData(image, 0, 0)
  }
  return ctx.canvas
}

const HALO = { palm: '#45c994', mesa: '#be5631', roadhouse: '#ff6355', hangar: '#64ffb7', frontier: '#ff912f', paddock: '#98dfff' }
const HABITAT_HALO = { radius: 66, dayAlpha: .66, nightAlpha: .32 }
const OUTPOST_HALO = { sideOffset: 30, frontY: 32, radius: 37 }

function landscape(ctx: Context, feature: Exclude<DesertFeature, 'casino'>, night: boolean): void {
  const natural = feature === 'palm' || feature === 'mesa'
  if (natural) {
    ctx.save()
    ctx.globalAlpha = night ? HABITAT_HALO.nightAlpha : HABITAT_HALO.dayAlpha
    glow(ctx, 0, 0, HABITAT_HALO.radius, HALO[feature])
    ctx.restore()
  } else if (night) {
    const { sideOffset, frontY, radius } = OUTPOST_HALO
    glow(ctx, -sideOffset, frontY, radius, HALO[feature])
    glow(ctx, sideOffset, frontY, radius, HALO[feature])
  }
}

export function drawDesertArt(ctx: Context, feature: DesertFeature, variant: number, finish: number, night: boolean): void {
  const image = cutout(feature, variant, finish, night)
  if (feature === 'casino') resortPlaza(ctx, variant, night)
  else landscape(ctx, feature, night)
  const { left, top, width } = feature === 'casino' ? ROOF : LOT
  ctx.save()
  ctx.shadowColor = night ? '#080d20df' : '#32180e9c'
  ctx.shadowBlur = 5
  ctx.shadowOffsetY = 3
  ctx.drawImage(image, left, top, width, width)
  ctx.restore()
  if (feature === 'casino') resortIllumination(ctx, variant, night)
}
