import { createGroundTileRandom } from '../groundTexture'
import type { Vector2 } from '@/domain/geometry/vector2'
import { CURB_ACCESS, type ZoneItem } from '../zoneItem'
import { isOutpost } from './catalog'
import { castDesertShadow } from './relief'
import { glow } from './lights'

type Context = CanvasRenderingContext2D
const BED = { curve: .13, step: .28, start: .38, base: 22, spread: 14, count: 8, grit: 2.3, center: .5 }
const AGGREGATE = { count: 115, width: 24, from: 39, size: 1.35, half: .5, border: 3, seam: 11 }
const PLANT = { inset: 2, step: 3, spread: 4, bud: 1.1, axis: 2.4 }
const SIDES = [-1, 1]
const ENTRY = { start: 34, end: 55, threshold: 48, apron: 52, step: 6, lamp: 1.6, halo: 8 }
const RESORT = { half: 51, width: 102, carpet: 9, rail: 1.2, planter: 14, length: 25, top: 50, height: 5 }
const GATE = { width: 14, post: 17, stripe: 3, step: 7, fence: 46, danger: 4, bar: 1.5 }
const TRAIL = { offset: 7, rut: 1.7, width: 12, half: .5, board: 3.5, stride: 4, edge: 36, gap: 20 }

function path(ctx: Context, points: readonly Vector2[], color: string, width: number): void {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  for (const { x, y } of points) ctx.lineTo(x, y)
  ctx.stroke()
}

function beacon(ctx: Context, x: number, y: number, night: boolean, color: string): void {
  const { lamp, halo } = ENTRY
  if (night) glow(ctx, x, y, halo, color)
  ctx.fillStyle = night ? '#fff8d5' : '#f2c16c'
  ctx.fillRect(x - lamp, y - lamp, lamp + lamp, lamp + lamp)
}

const FAN_RAIL = { width: 43, height: -38, span: 86, backing: 5, length: 7, lamp: 34, radius: 17, lampSize: 2.2, dust: 49 }
export function rallyVerge(ctx: Context, variant: number, night: boolean): void {
  const { width, height, span, backing, length, lamp, radius, lampSize, dust } = FAN_RAIL
  glow(ctx, 0, 0, dust, night ? '#634047' : '#b97747')
  ctx.fillStyle = night ? '#282338' : '#663832'
  ctx.fillRect(-width, height, span, backing)
  ctx.fillStyle = variant % SIDES.length ? '#ffb64c' : '#f76b40'
  for (let x = -width; x < width - length; x += length + length) ctx.fillRect(x, height, length, backing)
  for (const side of SIDES) {
    if (night) glow(ctx, lamp * side, height, radius, '#ffa431')
    ctx.fillStyle = night ? '#fff3b1' : '#e3d9be'
    ctx.fillRect(lamp * side - lampSize, height, lampSize + lampSize, backing)
  }
}

function garden(ctx: Context, side: number, night: boolean): void {
  const { inset, step, spread, bud, axis } = PLANT
  const { planter, length, top } = RESORT
  for (let i = inset; i < length; i += step) {
    const x = side * (planter + i)
    ctx.fillStyle = night ? '#36755b' : '#639343'
    ctx.fillRect(x - inset, top + 1, spread, step)
    ctx.fillStyle = night ? '#ffb683' : '#ffdb91'
    ctx.fillRect(x, top + axis + Math.sin(i), bud, bud)
  }
}

function arrival(ctx: Context, end: number, night: boolean): void {
  const { half, width, carpet, rail, planter, length, top, height } = RESORT
  const { threshold, step } = ENTRY
  ctx.fillStyle = night ? '#182139' : '#e7cf9f'
  ctx.fillRect(-half, threshold, width, end - threshold)
  ctx.fillStyle = night ? '#435066' : '#be996e'
  for (let x = -half; x < half; x += step) ctx.fillRect(x, threshold, rail, end - threshold)
  ctx.fillStyle = night ? '#971643' : '#b42340'
  ctx.fillRect(-carpet, threshold, carpet + carpet, end - threshold)
  for (const side of SIDES) {
    ctx.fillStyle = '#ffc554'
    ctx.fillRect(side * carpet, threshold, side * rail, end - threshold)
    ctx.fillStyle = night ? '#7d705e' : '#af8b61'
    ctx.fillRect(side * planter, top, side * length, height)
    ctx.fillStyle = night ? '#0b544d' : '#347154'
    ctx.fillRect(side * (planter + rail), top + 1, side * (length - rail - rail), height - 1)
    garden(ctx, side, night)
    beacon(ctx, side * (planter + length), top, night, '#02d8ff')
    beacon(ctx, side * carpet, end - rail, night, '#ff9924')
  }
}

function asphalt(ctx: Context, end: number, night: boolean, secured: boolean): void {
  const { start, threshold } = ENTRY
  const { width } = GATE
  const lip = width + ENTRY.step
  const shade = ctx.createLinearGradient(-width, 0, width, 0)
  const edge = secured ? (night ? '#363746' : '#8e8578') : (night ? '#252131' : '#746557')
  const middle = secured ? (night ? '#535769' : '#b6b0a2') : (night ? '#34303e' : '#504b4a')
  shade.addColorStop(0, edge)
  shade.addColorStop(AGGREGATE.half, middle)
  shade.addColorStop(1, edge)
  ctx.fillStyle = shade
  ctx.beginPath()
  ctx.moveTo(-lip, start)
  ctx.lineTo(lip, start)
  ctx.lineTo(width, threshold)
  ctx.lineTo(width, end - ENTRY.step)
  ctx.lineTo(lip, end)
  ctx.lineTo(-lip, end)
  ctx.lineTo(-width, end - ENTRY.step)
  ctx.lineTo(-width, threshold)
  ctx.closePath()
  ctx.fill()
  weather(ctx, end, secured)
  for (const side of SIDES) {
    const x = side * (width - 1)
    path(ctx, [{ x, y: threshold }, { x, y: end - ENTRY.step }, { x: side * (lip - 1), y: end }], night ? '#a69982' : '#f0dcad', 1)
  }
}

function weather(ctx: Context, end: number, secured: boolean): void {
  const { count, width, from, size, half, border, seam } = AGGREGATE
  const random = createGroundTileRandom(Math.floor(end), count)
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = random() > half ? '#ffefc423' : '#160d1525'
    ctx.fillRect(width * (random() - half), from + random() * (end - from), random() * size, 1)
  }
  for (const side of SIDES) {
    ctx.fillStyle = '#211b2222'
    ctx.fillRect(side * TRAIL.offset, ENTRY.start, side * border, end - ENTRY.start)
    if (!secured) continue
    ctx.fillStyle = '#2d202758'
    for (let y = ENTRY.threshold; y < end; y += seam) ctx.fillRect(0, y, side * GATE.width, 1)
    ctx.fillRect(0, ENTRY.start, half, end - ENTRY.start)
  }
}

function serviceStation(ctx: Context, end: number, night: boolean): void {
  asphalt(ctx, end, night, false)
  const { threshold, step } = ENTRY
  ctx.fillStyle = night ? '#a78144' : '#ffca57'
  for (let y = threshold; y < end - step; y += step) ctx.fillRect(-1, y, GATE.bar, GATE.stripe)
  path(ctx, [{ x: -14, y: 53 }, { x: -8, y: 56 }, { x: -7, y: 55 }, { x: -3, y: 59 }], '#17121d85', 1)
  for (const side of SIDES) beacon(ctx, side * GATE.post, threshold, night, '#ff9726')
}

function checkpoint(ctx: Context, end: number, night: boolean): void {
  asphalt(ctx, end, night, true)
  const { post, step, stripe, fence, danger, bar } = GATE
  const { threshold, apron } = ENTRY
  for (const side of SIDES) {
    ctx.fillStyle = '#282832'
    ctx.fillRect(side * post, threshold, side * (fence - post), danger)
    for (let x = post; x < fence; x += step) {
      path(ctx, [{ x: side * x, y: apron }, { x: side * (x + stripe), y: threshold }], '#e6ae36', stripe)
      ctx.fillStyle = night ? '#888e9b' : '#494947'
      ctx.fillRect(side * x, threshold - danger, bar, danger)
    }
    beacon(ctx, side * post, threshold, night, '#ff352c')
    for (let y = apron; y < end; y += step) beacon(ctx, side * GATE.width, y, night, '#03c3ff')
  }
}

function trail(ctx: Context, end: number, night: boolean, frontier: boolean): void {
  const { offset, width, rut, half, edge, stride, board, gap } = TRAIL
  const bend = frontier ? -offset : offset
  for (const side of SIDES) {
    const x = offset * side
    const line = [{ x, y: ENTRY.start }, { x, y: ENTRY.threshold }, { x: x + bend * half, y: end - ENTRY.step }, { x: x + bend, y: end }]
    path(ctx, line, night ? '#88624944' : '#bf80494d', width)
    path(ctx, line, night ? '#27192673' : '#81503680', rut)
    if (!frontier) continue
    for (let i = gap; i < edge; i += stride) {
      ctx.fillStyle = night ? '#554142' : '#955d33'
      ctx.fillRect(i * side, ENTRY.threshold + i % board, side * board, offset)
    }
    beacon(ctx, side * gap, ENTRY.threshold, night, '#ff822c')
  }
}

export function hasDesertGround({ feature, cast, desertLinks }: ZoneItem): boolean {
  return cast !== undefined || feature === 'casino' || isOutpost(feature) || desertLinks !== undefined
}

function soil(ctx: Context, { x, y }: Vector2, color: string, fleck: string, random: () => number): void {
  const { base, grit, spread, count, center } = BED
  const fade = ctx.createRadialGradient(x, y, 0, x, y, base)
  fade.addColorStop(0, `${color}bf`)
  fade.addColorStop(center, `${color}65`)
  fade.addColorStop(1, `${color}00`)
  ctx.fillStyle = fade
  ctx.fillRect(x - base, y - base, base + base, base + base)
  for (let i = 0; i < count; i++) {
    const w = random() * grit
    const tx = x + (random() - center) * (spread + spread)
    const ty = y + (random() - center) * (spread + spread)
    ctx.fillStyle = '#24152355'
    ctx.fillRect(tx, ty, w, w)
    ctx.fillStyle = fleck
    ctx.fillRect(tx, ty - 1, w, 1)
  }
}

function joinBeds(ctx: Context, item: ZoneItem, night: boolean): void {
  if (!item.desertLinks) return
  const stone = item.feature === 'mesa'
  const color = stone ? (night ? '#552f35' : '#b55c37') : (night ? '#163f3a' : '#687e39')
  const fleck = stone ? (night ? '#bb80608c' : '#ffc17aaf') : (night ? '#71ab6880' : '#bfc05cad')
  const random = createGroundTileRandom(item.variant, BED.count)
  for (const { x, y } of item.desertLinks) {
    for (let t = BED.start; t <= 1; t += BED.step) {
      const twist = (random() - BED.center) * BED.curve
      soil(ctx, { x: x * t - y * twist, y: y * t + x * twist }, color, fleck, random)
    }
  }
}

/** Always under the stamp layer. Local +Y faces the road. */
export function drawDesertGround(ctx: Context, item: ZoneItem, night: boolean): void {
  if (!hasDesertGround(item)) return
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.scale(item.size / CURB_ACCESS.unit, item.size / CURB_ACCESS.unit)
  joinBeds(ctx, item, night)
  castDesertShadow(ctx, item, night)
  ctx.rotate(item.angle)
  const end = Math.max(ENTRY.end, item.curbAccess ?? ENTRY.end)
  switch (item.feature) {
    case 'casino': arrival(ctx, end, night); break
    case 'roadhouse': serviceStation(ctx, end, night); break
    case 'hangar': checkpoint(ctx, end, night); break
    case 'frontier': case 'paddock': trail(ctx, end, night, item.feature === 'frontier'); break
  }
  ctx.restore()
}
