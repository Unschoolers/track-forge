import { pavementPoint } from './streetJoins'
import type { DistrictFeature } from './districtCatalog'
import type { ZoneItem } from './zoneItem'

const SIDES = [-1, 1]
const PIPE = {
  center: -39.5, garden: -36, span: .65, samples: 6,
  relief: 1.3, rail: 3.5, crown: 1.2, lip: .8, clamp: 2, reach: 2.8,
}
const GATE = {
  start: .59, edge: .87, top: 28, bottom: 50,
  first: 30, last: 46, interval: 4, width: 1.8, length: .26,
}
const SIGNAL = { near: 32, far: 45, post: 3, inset: 2, core: 1, halo: 14, intensity: .23 }
const RAMP = {
  oval: 1, twin: 5, half: 12, wall: 2, entry: 33, mouth: 4, depth: 16,
  groove: .75, spacing: 2, line: 1.2, mark: 5, tip: 41, rise: 3,
}

function neighbor(item: ZoneItem, side: number): DistrictFeature | undefined {
  return side < 0 ? item.frontage?.leftNeighbor : item.frontage?.rightNeighbor
}

function stroke(ctx: CanvasRenderingContext2D, color: string, width: number): void {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

// Draw a continuous run on the same curve as the curb. Turn the ends
// into the yard at a gap instead of laying pipe through the next district.
function serviceRun(ctx: CanvasRenderingContext2D, item: ZoneItem, depth: number, night: boolean): void {
  const { span, samples, relief, rail, crown, lip, clamp, reach } = PIPE
  const freight = item.feature === 'freight-block'
  const start = neighbor(item, -1) === item.feature ? -1 : -span
  const end = neighbor(item, 1) === item.feature ? 1 : span
  ctx.beginPath()
  const from = pavementPoint(item, start, depth + reach)
  if (start > -1) ctx.moveTo(from.x, from.y)
  for (let i = 0; i <= samples; i++) {
    const { x, y } = pavementPoint(item, start + (end - start) * i / samples, depth)
    ctx.lineTo(x, y)
  }
  if (end < 1) {
    const to = pavementPoint(item, end, depth + reach)
    ctx.lineTo(to.x, to.y)
  }
  stroke(ctx, '#10192688', rail + relief)
  const day = freight ? '#985e3a' : '#767455'
  stroke(ctx, night ? '#364152' : day, rail)
  stroke(ctx, night ? '#817c77' : '#dbc193', crown)
  ctx.beginPath()
  for (const at of [-span, 0, span]) {
    const a = pavementPoint(item, at, depth - clamp)
    const b = pavementPoint(item, at, depth + clamp)
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
  }
  stroke(ctx, '#282f37', clamp)
  stroke(ctx, night ? '#677281' : '#bdc0ac', lip)
}

function signal(ctx: CanvasRenderingContext2D, item: ZoneItem, side: number, night: boolean): void {
  const { near, far, post, inset, core, halo, intensity } = SIGNAL
  const at = side * GATE.edge
  const { x, y } = pavementPoint(item, at, side < 0 ? near : far)
  const lamp = side < 0 ? '#ff3446' : '#24f5bd'
  ctx.fillStyle = '#121b24'
  ctx.fillRect(x - post, y - post, post + post, post + post)
  ctx.fillStyle = night ? lamp : '#be9553'
  ctx.fillRect(x - inset, y - inset, inset + inset, inset + inset)
  if (!night) return
  const glow = ctx.createRadialGradient(x, y, 0, x, y, halo)
  glow.addColorStop(0, '#fff9e6')
  glow.addColorStop(intensity, `${lamp}c9`)
  glow.addColorStop(1, `${lamp}00`)
  ctx.fillStyle = glow
  ctx.fillRect(x - halo, y - halo, halo + halo, halo + halo)
  ctx.fillStyle = '#fff6dc'
  ctx.fillRect(x - core, y - core, core + core, core + core)
}

// Both halves fade to the same worn concrete at the property line.
function threshold(ctx: CanvasRenderingContext2D, item: ZoneItem, side: number, night: boolean): void {
  const { start, top, bottom } = GATE
  const inner = pavementPoint(item, start * side, top)
  const outer = pavementPoint(item, side, top)
  const toe = pavementPoint(item, side, bottom)
  const heel = pavementPoint(item, start * side, bottom)
  const color = night ? '#253244' : '#827e73'
  const wash = ctx.createLinearGradient(inner.x, inner.y, outer.x, outer.y)
  wash.addColorStop(0, `${color}00`)
  wash.addColorStop(1, color)
  ctx.fillStyle = wash
  ctx.beginPath()
  ctx.moveTo(inner.x, inner.y)
  ctx.lineTo(outer.x, outer.y)
  ctx.lineTo(toe.x, toe.y)
  ctx.lineTo(heel.x, heel.y)
  ctx.closePath()
  ctx.fill()
}

function crossing(ctx: CanvasRenderingContext2D, item: ZoneItem, side: number, night: boolean): void {
  const { first, last, interval, length, width } = GATE
  ctx.beginPath()
  for (let y = first; y <= last; y += interval) {
    const a = pavementPoint(item, side * (1 - length), y)
    const b = pavementPoint(item, side, y)
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
  }
  stroke(ctx, night ? '#8974559e' : '#f1dfaca1', width)
}

function garage(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const { oval, twin, half, wall, entry, depth, mouth, spacing, groove, line, mark, tip, rise } = RAMP
  if (item.variant !== oval && item.variant !== twin) return
  const { y } = pavementPoint(item, 0, entry)
  const face = ctx.createLinearGradient(0, y, 0, y + depth)
  face.addColorStop(0, '#060e18')
  face.addColorStop(1, night ? '#233249' : '#646461')
  ctx.fillStyle = night ? '#55637b' : '#bbb8aa'
  ctx.fillRect(-half - wall, y, half + half + wall + wall, depth)
  ctx.fillStyle = face
  ctx.fillRect(-half, y, half + half, depth)
  ctx.fillStyle = '#0e19266b'
  for (let offset = mouth; offset < depth; offset += spacing) ctx.fillRect(-half, y + offset, half + half, groove)
  ctx.fillStyle = night ? '#ffda7c' : '#e3b744'
  for (const x of [-half, half - wall]) ctx.fillRect(x, y, wall, mouth)
  const point = pavementPoint(item, 0, tip)
  ctx.beginPath()
  ctx.moveTo(-mark, point.y + rise)
  ctx.lineTo(0, point.y)
  ctx.lineTo(mark, point.y + rise)
  stroke(ctx, '#f7e8b693', line)
}

export function drawStreetConnections(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const freight = item.feature === 'freight-block'
  if (freight) serviceRun(ctx, item, PIPE.center, night)
  if (item.feature === 'old-town-block') serviceRun(ctx, item, PIPE.garden, night)
  if (item.feature === 'downtown-block') garage(ctx, item, night)
  if (item.curbAccess !== undefined) return
  for (const side of SIDES) {
    const next = neighbor(item, side)
    if (next === item.feature) continue
    if (next) threshold(ctx, item, side, night)
    if (next && (freight || next === 'freight-block')) crossing(ctx, item, side, night)
    if (freight) signal(ctx, item, side, night)
  }
}
