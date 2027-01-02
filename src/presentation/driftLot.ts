import type { Vector2 } from '@/domain/model'
import { DRIFT_HALF_WIDTH, type DriftCourse, type DriftGate } from '@/domain/race/driftCourse'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { buildRoadRibbon, type RoadRibbonSample } from '@/domain/track/trackGeometry'
import { HALF } from '@/domain/race/driftLayouts'
import type { PlaceCone } from './courseCones'
import { CONE_STAMP_OFFSET, RoadStamp, STAMPS } from '@/presentation/roadDecorationArt'
import asphalt from '@/assets/environments/cityscape/service-asphalt.webp'
import blue from '@/assets/vehicles/blue.webp'
import green from '@/assets/vehicles/green.webp'
import red from '@/assets/vehicles/red.webp'
import yellow from '@/assets/vehicles/yellow.webp'

export const CONE = { radius: 12, size: 24, density: 2, stride: 5 }
const HEX = { radix: 16, digits: 6 }
const GATE = { offset: 61, width: 10, length: 12, stroke: 2, square: 8, pairs: 2 }
const EDGE = { overview: 5, world: 1.6 }
const ARROW = { mapScale: 2, stride: 30, first: 14, halfWidth: 12, tail: 6, tip: 5 }

export const paints = { blue, red, green, yellow }

export async function loadImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

export function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D required')
  return ctx
}

export async function parking() {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 768
  const ctx = context(tile)
  const image = await loadImage(asphalt)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, tile.width, tile.height)
  const pattern = ctx.createPattern(tile, 'repeat')
  if (!pattern) throw new Error('Missing asphalt')
  pattern.setTransform(new DOMMatrix().scale(HALF))
  return pattern
}

export function trace(positions: readonly Vector2[], closed: boolean): Path2D {
  const path = new Path2D()
  for (const point of positions) path.lineTo(point.x, point.y)
  if (closed) path.closePath()
  return path
}

export function coneSprite(sample: RoadRibbonSample) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = CONE.size * CONE.density
  const ctx = context(tile)
  const stamp = new RoadStamp(sample, 1, false)
  STAMPS['cones-right'].draw(stamp, 0)
  const origin = stamp.point([CONE_STAMP_OFFSET, 0])
  ctx.translate(tile.width * HALF, tile.height * HALF)
  ctx.scale(CONE.density, CONE.density)
  ctx.rotate(-Math.PI * HALF - Math.atan2(sample.tangent.y, sample.tangent.x))
  ctx.translate(-origin.x, -origin.y)
  for (const polygon of stamp.polygons) {
    ctx.fillStyle = `#${polygon.color.toString(HEX.radix).padStart(HEX.digits, '0')}`
    ctx.globalAlpha = polygon.alpha
    ctx.fill(trace(polygon.points, true))
  }
  return tile
}

function paintGate(ctx: CanvasRenderingContext2D, gate: DriftGate) {
  ctx.save()
  ctx.translate(gate.center.x, gate.center.y)
  ctx.rotate(Math.atan2(gate.tangent.y, gate.tangent.x))
  if (gate.kind === 'checkpoint') {
    ctx.fillStyle = '#7bf6eeaa'
    ctx.fillRect(-1, -DRIFT_HALF_WIDTH, GATE.stroke, DRIFT_HALF_WIDTH + DRIFT_HALF_WIDTH)
    for (const side of [-1, 1]) {
      ctx.fillRect(-GATE.width * HALF, side * GATE.offset - GATE.length * HALF, GATE.width, GATE.length)
    }
  } else {
    const { square, pairs } = GATE
    const count = DRIFT_HALF_WIDTH / square
    for (let i = -count; i < count; i++) {
      ctx.fillStyle = '#141620'
      ctx.fillRect(-square, i * square, square * pairs, square)
      ctx.fillStyle = '#fffbef'
      ctx.fillRect(i % pairs ? -square : 0, i * square, square, square)
    }
  }
  ctx.restore()
}

function offset(point: RoadRibbonSample, distance: number) {
  return { x: point.center.x + point.normal.x * distance, y: point.center.y + point.normal.y * distance }
}

function drawArrow(ctx: CanvasRenderingContext2D, point: RoadRibbonSample, overview: boolean) {
  ctx.save()
  ctx.translate(point.center.x, point.center.y)
  ctx.rotate(Math.atan2(point.tangent.y, point.tangent.x))
  if (overview) ctx.scale(ARROW.mapScale, ARROW.mapScale)
  ctx.strokeStyle = overview ? '#fff6d3dc' : '#fff6d387'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(-ARROW.tail, -ARROW.halfWidth)
  ctx.lineTo(ARROW.tip, 0)
  ctx.lineTo(-ARROW.tail, ARROW.halfWidth)
  ctx.stroke()
  ctx.restore()
}

/** Only the Solo overview supplies its parking texture. Race and editor paint at world scale. */
export function lot(path: RoadPath, course: Pick<DriftCourse, 'gates'>, overview?: CanvasPattern, placeCone?: PlaceCone) {
  const samples = buildRoadRibbon(path)
  if (!samples[0]) throw new Error('Missing ribbon')
  const sprite = placeCone ? undefined : coneSprite(samples[0])
  const border = [-DRIFT_HALF_WIDTH, DRIFT_HALF_WIDTH].map(side => ({
    line: trace(samples.map(sample => offset(sample, side)), path.closed),
    cones: samples.filter((_, i) => i % CONE.stride === 0).map(sample => offset(sample, side)),
  }))
  if (placeCone) {
    for (const edge of border) for (const position of edge.cones) placeCone(position, 0)
  }
  const lane = trace(path.points, path.closed)
  const arrows = samples.filter((_, i) => i % ARROW.stride === ARROW.first)
  return (ctx: CanvasRenderingContext2D, center: Vector2, radius: number) => {
    if (overview) {
      ctx.fillStyle = overview
      ctx.fillRect(center.x - radius, center.y - radius, radius + radius, radius + radius)
      ctx.fillStyle = '#05172a66'
      ctx.fillRect(center.x - radius, center.y - radius, radius + radius, radius + radius)
    }
    ctx.strokeStyle = overview ? '#030a17a6' : '#080d1a4d'
    ctx.lineWidth = DRIFT_HALF_WIDTH + DRIFT_HALF_WIDTH
    ctx.stroke(lane)
    for (const point of arrows) drawArrow(ctx, point, !!overview)
    for (const gate of course.gates) paintGate(ctx, gate)
    ctx.strokeStyle = overview ? '#ffb15e' : '#ffc95dad'
    ctx.lineWidth = overview ? EDGE.overview : EDGE.world
    for (const edge of border) {
      ctx.stroke(edge.line)
      if (!sprite) continue
      for (const cone of edge.cones) {
        if (Math.abs(cone.x - center.x) < radius && Math.abs(cone.y - center.y) < radius)
          ctx.drawImage(sprite, cone.x - CONE.radius, cone.y - CONE.radius, CONE.size, CONE.size)
      }
    }
  }
}
