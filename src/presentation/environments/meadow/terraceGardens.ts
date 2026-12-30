import { TAU } from '@/domain/config'
import { fillArtPolygon, strokeArtPath } from '../zoneArtGeometry'
import { fillArtEllipse } from '../zoneArtMaterials'

export interface TerraceBrush {
  ctx: CanvasRenderingContext2D
  night: boolean
  random(): number
}

const HALF = .5
const FLOWER = {
  petals: 6, core: .83, radius: 1.22, oval: .85, length: 1.19,
  buds: 6, stem: .55, spread: 16, rise: 4, cluster: 11, fern: 3,
}
const LEAF = {
  count: 53, length: 9, width: 2.25, spread: 12, wander: 11, flare: TAU, shadow: 1.6,
}
const WING = {
  large: 16, low: 6, small: 10, high: 13, point: 3, inner: 12, line: 1.2, head: 4,
  fringe: 2, spot: 1.4, glow: 21, innerGlow: .15, outerGlow: .37,
}

function bloom({ ctx, night }: TerraceBrush, x: number, y: number, tint: string): void {
  const { petals, core, radius, oval, length } = FLOWER
  ctx.save()
  ctx.translate(x, y)
  fillArtEllipse(ctx, { x: 0, y: core, rx: radius + length, ry: radius + length }, '#09162696')
  for (let p = 0; p < petals; p++) {
    ctx.rotate(TAU / petals)
    fillArtEllipse(ctx, { x: 0, y: radius, rx: oval, ry: length }, tint)
  }
  fillArtEllipse(ctx, { x: 0, y: 0, rx: core, ry: core }, night ? '#ffdf89' : '#db6c12')
  ctx.restore()
}

function leaves({ ctx, random, night }: TerraceBrush): void {
  const { count, length, width, spread, wander, flare, shadow } = LEAF
  for (let i = 0; i < count; i++) {
    const h = length * (HALF + random()), w = width * (HALF + random())
    ctx.save()
    ctx.translate(spread * (random() - HALF), wander * (random() - HALF))
    ctx.rotate(flare * (random() - HALF))
    const root = { x: 0, y: 0 }, tip = { x: 0, y: -h }
    const mid = { x: -w, y: -h * HALF }
    fillArtEllipse(ctx, { x: 0, y: mid.y + shadow, rx: w, ry: -mid.y }, '#07172270')
    fillArtPolygon(ctx, [root, mid, tip, { x: w, y: mid.y }], night ? '#317060' : '#316127')
    const sun = night ? '#498573' : '#95b74a'
    fillArtPolygon(ctx, [root, mid, tip], random() > HALF ? sun : '#78973d8f')
    strokeArtPath(ctx, [root, tip], '#e4e88c52', FLOWER.stem)
    ctx.restore()
  }
}

function spray(brush: TerraceBrush, variant: number): void {
  const { ctx, random, night } = brush
  const { stem, spread, rise, cluster, buds, fern } = FLOWER
  const colors = night ? ['#ffd181', '#aacde2', '#eeb4ca'] : ['#ffcf34', '#fffee7', '#ff9873']
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, spread)
  shadow.addColorStop(0, '#05161ce5')
  shadow.addColorStop(1, '#031d1a00')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: spread, ry: spread }, shadow)
  leaves(brush)
  if (variant >= fern) return
  for (let n = 0; n < buds; n++) {
    const x = (random() - HALF) * spread, y = (random() - HALF) * cluster - rise
    const start = { x: x * HALF, y: 0 }
    strokeArtPath(ctx, [start, { x, y }], night ? '#508a76' : '#b9cf63', stem)
    bloom(brush, x, y, colors[variant % colors.length] ?? '#ffcf34')
  }
}

function monarch(ctx: CanvasRenderingContext2D): void {
  const { large, low, small, high, point, inner, line, fringe, spot, head } = WING
  for (const direction of [-1, 1]) {
    ctx.save()
    ctx.scale(direction, 1)
    const root = { x: 0, y: 0 }, lower = { x: small, y: high }
    const top = { x: large, y: -high }, fold = { x: small, y: point }
    fillArtPolygon(ctx, [root, top, { x: large, y: 0 }, fold, lower, { x: point, y: small }], '#231830')
    fillArtPolygon(ctx, [root, { x: inner, y: -small }, { x: inner, y: -fringe }, fold], '#ffb127')
    fillArtPolygon(ctx, [root, fold, { x: low, y: small }], '#fb5b1b')
    strokeArtPath(ctx, [root, { x: inner, y: -head }], '#75242d', line)
    fillArtEllipse(ctx, { x: large - fringe, y: -low, rx: spot, ry: spot }, '#fff4ab')
    ctx.restore()
  }
  fillArtEllipse(ctx, { x: 0, y: 0, rx: line, ry: WING.low }, '#1b1a24')
}

function lantern(ctx: CanvasRenderingContext2D): void {
  const { glow, fringe } = WING
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, glow)
  halo.addColorStop(0, '#ffffdb')
  halo.addColorStop(WING.innerGlow, '#ffef7ce0')
  halo.addColorStop(WING.outerGlow, '#ffdb5290')
  halo.addColorStop(1, '#cde12400')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: glow, ry: glow }, halo)
  fillArtEllipse(ctx, { x: 0, y: 0, rx: fringe, ry: fringe }, '#ffffed')
}

export function paintTerraceDetail(brush: TerraceBrush, variant: number, insect: boolean): void {
  if (!insect) spray(brush, variant)
  else if (brush.night) lantern(brush.ctx)
  else monarch(brush.ctx)
}
