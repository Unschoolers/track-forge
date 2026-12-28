import { TAU } from '@/domain/config'
import { createGroundTileRandom } from './groundTexture'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

interface Block {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const HALF = .5
const RELIEF_DEPTH = .75
const CITY_SHADOW = { x: 5, y: 7, spread: 7, alpha: .48 }
const CORNER = { w: 3, h: 3 }
const PALETTE = {
  steel: '#404d51', black: '#282e35', concrete: '#aea99a', wood: '#a47a4e',
  leaf: ['#51693f', '#78934a', '#385840'], soil: '#574b3e',
} as const

function block(ctx: CanvasRenderingContext2D, { x, y, w, h }: Block, albedo: string, night: boolean): void {
  ctx.fillStyle = flatArtColor(albedo, night)
  ctx.fillRect(x, y, w, h)
}

function raisedBlock(ctx: CanvasRenderingContext2D, body: Block, albedo: string, night: boolean): void {
  const { x, y, w, h } = body
  const area = { x: x + w * HALF, y: y + h * HALF, rx: w * HALF, ry: h * HALF }
  ctx.fillStyle = reliefFill(ctx, area, { albedo, finish: 'stone' }, night, RELIEF_DEPTH)
  ctx.fillRect(x, y, w, h)
}

function blockShadow(ctx: CanvasRenderingContext2D, { x, y, w, h }: Block, night: boolean): void {
  const shadow = CITY_SHADOW
  softArtShadow(ctx, {
    x: x + w * HALF + shadow.x, y: y + h * HALF + shadow.y,
    rx: w * HALF + shadow.spread, ry: h * HALF + shadow.spread,
  }, night, shadow.alpha)
}

const YARD = [
  { cargo: { x: -42, y: -25, w: 82, h: 40 }, color: '#ad5943', pallet: { x: 7, y: 23, w: 32, h: 19 } },
  { cargo: { x: -40, y: -25, w: 71, h: 35 }, color: '#557c87', pallet: { x: -34, y: 19, w: 38, h: 20 } },
  { cargo: { x: -39, y: -25, w: 72, h: 42 }, color: '#c18e44', pallet: { x: -11, y: 24, w: 40, h: 18 } },
  { cargo: { x: -43, y: -20, w: 82, h: 39 }, color: '#72917d', pallet: { x: -36, y: -42, w: 27, h: 17 } },
] as const
const CARGO = {
  rim: 3, frame: 5, depth: 7, ridge: 5, ridgeThin: 1.5, ridgeOpacity: .47,
  wear: { count: 18, salt: 0xf7a1, inset: 6, width: 1.6, height: 4.2, opacity: .42 },
  plate: { w: 10, h: 4, margin: 7, mark: 1.1, opacity: .75 },
}

function cargoRoof(ctx: CanvasRenderingContext2D, body: Block, night: boolean): void {
  const { x, y, w, h } = body
  const { rim, frame, ridge, ridgeThin, ridgeOpacity } = CARGO
  ctx.globalAlpha *= ridgeOpacity
  for (let px = x + frame; px < x + w - frame; px += ridge) {
    block(ctx, { x: px, y: y + rim, w: ridgeThin, h: h - rim - rim }, PALETTE.steel, night)
    block(ctx, { x: px + ridgeThin, y: y + rim, w: ridgeThin, h: h - rim - rim }, '#c8baa0', night)
  }
  ctx.globalAlpha /= ridgeOpacity
  for (const px of [x + rim, x + w - rim - CORNER.w]) {
    for (const py of [y + rim, y + h - rim - CORNER.h]) block(ctx, { x: px, y: py, ...CORNER }, PALETTE.black, night)
  }
}

function cargoWear(ctx: CanvasRenderingContext2D, body: Block, variant: number, night: boolean): void {
  const { x, y, w, h } = body
  const { wear, plate } = CARGO
  const random = createGroundTileRandom(variant, wear.salt)
  ctx.globalAlpha *= wear.opacity
  for (let i = 0; i < wear.count; i++) {
    const px = x + wear.inset + random() * (w - wear.inset - wear.inset)
    const py = y + wear.inset + random() * (h - wear.inset - wear.inset)
    block(ctx, { x: px, y: py, w: wear.width, h: random() * wear.height }, random() < HALF ? '#e9ceb0' : '#784435', night)
  }
  ctx.globalAlpha /= wear.opacity
  const tag = { x: x + w - plate.margin - plate.w, y: y + h - plate.margin - plate.h, w: plate.w, h: plate.h }
  ctx.globalAlpha *= plate.opacity
  block(ctx, tag, PALETTE.black, night)
  for (const px of [tag.x + plate.mark, tag.x + tag.w * HALF]) {
    block(ctx, { x: px, y: tag.y + plate.mark, w: plate.mark, h: plate.mark + plate.mark }, '#dcd3b1', night)
  }
  ctx.globalAlpha /= plate.opacity
}

function cargoContainer(ctx: CanvasRenderingContext2D, body: Block, color: string, variant: number, night: boolean): void {
  blockShadow(ctx, body, night)
  block(ctx, { ...body, y: body.y + CARGO.depth }, PALETTE.steel, night)
  raisedBlock(ctx, body, color, night)
  cargoRoof(ctx, body, night)
  cargoWear(ctx, body, variant, night)
}

const PALLET = { slats: 6, gap: 1.2, inset: 2.2, frame: 3.8, colors: ['#b28c5d', PALETTE.wood] }

function woodPallet(ctx: CanvasRenderingContext2D, body: Block, night: boolean): void {
  const { x, y, w, h } = body
  const { slats, gap, inset, frame } = PALLET
  blockShadow(ctx, body, night)
  block(ctx, body, '#5b4e38', night)
  const sw = (w - inset - inset) / slats
  for (let i = 0; i < slats; i++) {
    raisedBlock(ctx, { x: x + inset + i * sw, y: y + inset, w: sw - gap, h: h - inset - inset }, PALLET.colors[i % PALLET.colors.length] ?? PALETTE.wood, night)
  }
  for (const py of [y + inset, y + h - inset - frame]) {
    block(ctx, { x: x + inset, y: py, w: w - inset - inset, h: frame }, '#98754c', night)
  }
}

export function drawCityContainer(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { cargo, color, pallet } = YARD[variant] ?? YARD[0]
  cargoContainer(ctx, cargo, color, variant, night)
  woodPallet(ctx, pallet, night)
}

const PLANTERS = [
  { base: '#a96550', edge: '#d5b88d', flowers: '#eddca5', round: true },
  { base: '#6f8274', edge: '#c1c4ae', flowers: '#e2a2a2', round: false },
  { base: '#8c8171', edge: '#ddd0af', flowers: '#a6bade', round: true },
  { base: '#977768', edge: '#d2b4a3', flowers: '#eacf80', round: false },
] as const
const PLANT = {
  rx: 33, ry: 30, rim: .93, bed: .78, count: 38, salt: 0xa5e37, foliage: 9, bloom: 2.35,
  spread: .65, leafWidth: .65, widthVariation: .32, leafHeight: .44, heightVariation: .24, bloomInterval: 3,
}

function planterBase(ctx: CanvasRenderingContext2D, style: typeof PLANTERS[number], night: boolean): void {
  const { rx, ry, bed, rim } = PLANT
  const { x, y, spread, alpha } = CITY_SHADOW
  const outer = { x: 0, y: 0, rx, ry }
  softArtShadow(ctx, { x, y, rx: rx + spread, ry: ry + spread }, night, alpha)
  if (style.round) {
    fillArtEllipse(ctx, outer, reliefFill(ctx, outer, { albedo: style.base, finish: 'stone' }, night))
    fillArtEllipse(ctx, { ...outer, rx: rx * rim, ry: ry * rim }, flatArtColor(style.edge, night))
    fillArtEllipse(ctx, { ...outer, rx: rx * bed, ry: ry * bed }, flatArtColor(PALETTE.soil, night))
    return
  }
  raisedBlock(ctx, { x: -rx, y: -ry, w: rx + rx, h: ry + ry }, style.base, night)
  block(ctx, { x: -rx * rim, y: -ry * rim, w: rx * rim / HALF, h: ry * rim / HALF }, style.edge, night)
  block(ctx, { x: -rx * bed, y: -ry * bed, w: rx * bed / HALF, h: ry * bed / HALF }, PALETTE.soil, night)
}

function plantedLeaves(ctx: CanvasRenderingContext2D, style: typeof PLANTERS[number], variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, PLANT.salt)
  const { rx, ry, count, foliage, bloom, spread, leafWidth, widthVariation, leafHeight, heightVariation, bloomInterval } = PLANT
  for (let i = 0; i < count; i++) {
    const a = random() * TAU
    const r = Math.sqrt(random()) * spread
    const x = Math.cos(a) * rx * r, y = Math.sin(a) * ry * r
    const area = { x, y, rx: foliage * (leafWidth + random() * widthVariation), ry: foliage * (leafHeight + random() * heightVariation) }
    const leaf = PALETTE.leaf[i % PALETTE.leaf.length] ?? PALETTE.leaf[0]
    fillArtEllipse(ctx, area, reliefFill(ctx, area, { albedo: leaf, finish: 'leaf' }, night))
    if (i % bloomInterval === 0) {
      fillArtEllipse(ctx, { x, y, rx: bloom, ry: bloom }, flatArtColor(style.flowers, night))
      fillArtEllipse(ctx, { x, y, rx: 1, ry: 1 }, flatArtColor('#e6b95a', night))
    }
  }
}

export function drawCityPlanter(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = PLANTERS[variant] ?? PLANTERS[0]
  planterBase(ctx, style, night)
  plantedLeaves(ctx, style, variant, night)
}

const BENCHES = [
  { w: 74, h: 26, wood: '#b18b60', frame: '#394c46' },
  { w: 68, h: 29, wood: '#a95e4a', frame: '#626962' },
  { w: 79, h: 24, wood: '#c5a477', frame: '#3a504b' },
  { w: 60, h: 32, wood: '#8da7a5', frame: '#3d4c52' },
] as const
const BENCH = { legWidth: 5, legReach: 5, inset: 8, slats: 4, seam: 1, backHeight: 8 }

export function drawCityBench(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { w, h, wood, frame } = BENCHES[variant] ?? BENCHES[0]
  const { legWidth, legReach, inset, slats, seam, backHeight } = BENCH
  const body = { x: -w * HALF, y: -h * HALF, w, h }
  blockShadow(ctx, body, night)
  for (const x of [body.x + inset, -body.x - inset - legWidth]) {
    block(ctx, { x, y: body.y - legReach, w: legWidth, h: h + legReach + legReach }, frame, night)
  }
  for (let i = 0; i < slats; i++) {
    const sy = body.y + i * h / slats
    raisedBlock(ctx, { x: body.x, y: sy, w, h: h / slats - seam }, wood, night)
  }
  raisedBlock(ctx, { x: body.x, y: body.y - backHeight, w, h: backHeight - seam }, frame, night)
}

const FESTIVAL_COLORS = [
  ['#d97743', '#ecd49c'], ['#5891af', '#edddbc'], ['#9872ab', '#ecd59c'], ['#a65048', '#e3bd6c'],
] as const
const FESTIVAL = { x: -39, y: -29, w: 78, h: 58, post: 5, panels: 6, seam: 2, valance: 6 }

/** A small static striped hospitality canopy, not an animated or collidable prop. */
export function drawCityFestival(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { x, y, w, h, post, panels, seam, valance } = FESTIVAL
  const colors = FESTIVAL_COLORS[variant] ?? FESTIVAL_COLORS[0]
  blockShadow(ctx, FESTIVAL, night)
  for (const px of [x, x + w - post]) {
    block(ctx, { x: px, y: y + h, w: post, h: post + post }, PALETTE.steel, night)
  }
  const pw = w / panels
  for (let i = 0; i < panels; i++) {
    const albedo = colors[i % colors.length] ?? colors[0]
    raisedBlock(ctx, { x: x + i * pw, y, w: pw, h }, albedo, night)
    raisedBlock(ctx, { x: x + i * pw, y: y + h - valance, w: pw - seam, h: valance }, albedo, night)
  }
  block(ctx, { x, y: y + h * HALF, w, h: seam }, '#d0c2a6', night)
}
