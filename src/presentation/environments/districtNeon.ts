import type { DistrictFeature } from './districtCatalog'

// Lot coordinates in the overhead atlas. Breaks in the tubes leave the
// elevator rooms, vents, antennas and landing markings unobstructed.
const CROWN = {
  stepped: 0, atrium: 1, landing: 2, triangle: 4, bridge: 5, pool: 6,
  atriumX: 32, atriumY: 25, atriumCenter: -8, start: .26, end: 1.29,
  poolX: 7, poolY: -8, radiusX: 18, radiusY: 22, tilt: .37, from: -.93, to: 1.06,
}
const TUBE = { rose: '#ff1879', lagoon: '#0aeaff', orchid: '#be59ff', tangerine: '#ff723d' }
const BANDS = [
  { width: 12, intensity: '15' }, { width: 6, intensity: '44' },
  { width: 2.7, intensity: 'd9' }, { width: .92, intensity: 'ff' },
]
const GABLE = { side: 27, base: 16, top: -35, corner: 22, rise: 9, tip: 3 }
const HOTEL = { outer: 31, inner: 19, back: -30, face: 15, step: 6, link: 7, deck: -5 }
const CANOPY = { half: 12, front: 30, lip: 2 }
const ALTERNATE = 2

function tube(ctx: CanvasRenderingContext2D, color: string): void {
  for (const { width, intensity } of BANDS) {
    ctx.lineWidth = width
    ctx.strokeStyle = width < 1 ? '#fffaff' : color + intensity
    ctx.stroke()
  }
}

function atrium(ctx: CanvasRenderingContext2D, color: string): void {
  const { atriumX, atriumY, atriumCenter, start, end } = CROWN
  for (const turn of [0, Math.PI]) {
    ctx.beginPath()
    ctx.ellipse(0, atriumCenter, atriumX, atriumY, 0, turn + start, turn + end)
    tube(ctx, color)
    ctx.beginPath()
    ctx.ellipse(0, atriumCenter, atriumX, atriumY, 0, turn + Math.PI - end, turn + Math.PI - start)
    tube(ctx, color)
  }
}

function tower(ctx: CanvasRenderingContext2D, color: string): void {
  const { outer, inner, back, face, step } = HOTEL
  ctx.beginPath()
  for (const side of [-1, 1]) {
    ctx.moveTo(side * inner, back - step)
    ctx.lineTo(side * (outer - step), back - step)
    ctx.lineTo(side * (outer - step), back)
    ctx.lineTo(side * outer, back)
    ctx.lineTo(side * outer, face)
    ctx.lineTo(side * (outer - step), face)
    ctx.lineTo(side * (outer - step), face + step)
    ctx.lineTo(side * inner, face + step)
  }
  tube(ctx, color)
}

function triangle(ctx: CanvasRenderingContext2D, color: string): void {
  const { side, base, top, corner, rise, tip } = GABLE
  ctx.beginPath()
  for (const sign of [-1, 1]) {
    ctx.moveTo(sign * tip, top)
    ctx.lineTo(sign * side, rise)
    ctx.lineTo(sign * corner, base)
    ctx.lineTo(sign * tip, base)
  }
  tube(ctx, color)
}

function bridge(ctx: CanvasRenderingContext2D, color: string): void {
  const { outer, back, face, link, deck } = HOTEL
  ctx.beginPath()
  for (const sign of [-1, 1]) {
    ctx.moveTo(sign * outer, back)
    ctx.lineTo(sign * outer, face)
  }
  tube(ctx, color)
  ctx.beginPath()
  ctx.moveTo(-link, deck)
  ctx.lineTo(link, deck)
  tube(ctx, TUBE.lagoon)
}

function crown(ctx: CanvasRenderingContext2D, variant: number, color: string): void {
  const { stepped, atrium: oval, triangle: delta, bridge: twin, pool, poolX, poolY, radiusX, radiusY, tilt, from, to } = CROWN
  if (variant === stepped) tower(ctx, color)
  if (variant === oval) atrium(ctx, color)
  if (variant === delta) triangle(ctx, color)
  if (variant === twin) bridge(ctx, color)
  if (variant === pool) {
    ctx.beginPath()
    ctx.ellipse(poolX, poolY, radiusX, radiusY, tilt, from, to)
    tube(ctx, TUBE.lagoon)
  }
}

export function districtAccent(feature: DistrictFeature, variant: number, finish: number): string | undefined {
  if (feature === 'old-town-block' && variant === 0) return finish % ALTERNATE ? TUBE.tangerine : TUBE.rose
  if (feature !== 'downtown-block' || variant === CROWN.landing) return
  if (variant === CROWN.pool) return TUBE.rose
  if (variant === CROWN.bridge) return TUBE.orchid
  return (variant + finish) % ALTERNATE ? TUBE.lagoon : TUBE.rose
}

type NeonContext = CanvasRenderingContext2D

function startTubes(ctx: NeonContext): void {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
}

export function drawTowerNeon(ctx: NeonContext, variant: number, finish: number): void {
  const color = districtAccent('downtown-block', variant, finish)
  if (!color) return
  startTubes(ctx)
  crown(ctx, variant, color)
  ctx.restore()
}

/** The entrance remains above its pool of reflected light on the sidewalk. */
export function drawEntranceNeon(ctx: NeonContext, color: string): void {
  const { half, front, lip } = CANOPY
  startTubes(ctx)
  ctx.beginPath()
  ctx.moveTo(-half, front - lip)
  ctx.lineTo(-half, front)
  ctx.lineTo(half, front)
  ctx.lineTo(half, front - lip)
  tube(ctx, color)
  ctx.restore()
}

export function drawDistrictNeon(ctx: NeonContext, feature: DistrictFeature, variant: number, finish: number): void {
  const color = districtAccent(feature, variant, finish)
  if (!color) return
  if (feature === 'downtown-block') drawTowerNeon(ctx, variant, finish)
  drawEntranceNeon(ctx, color)
}
