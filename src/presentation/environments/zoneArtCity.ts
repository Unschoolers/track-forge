import { flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

interface Block {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const HALF = .5
const RELIEF_DEPTH = .75
const CITY_SHADOW = { x: 5, y: 7, spread: 7, alpha: .48 }
const PALETTE = { steel: '#404d51', black: '#282e35', wood: '#a47a4e' }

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
