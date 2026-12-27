import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { createGroundTileRandom, GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import type { BankSegment } from './terrainBitmapPrimitives'

export interface ShorelineDetailColors {
  readonly stone: readonly [shadow: string, face: string, light: string]
  readonly reeds?: readonly [dark: string, light: string]
}

interface ShoreDetail extends Vector2 {
  readonly radius: number
  readonly angle: number
  readonly tuft: boolean
}

const DETAIL_CELL_SIZE = 12
const DETAIL_REACH = 10
const LAND_BANK_LIMIT = 12

function nearContour(point: Vector2, { start, end }: BankSegment): boolean {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = dx * dx + dy * dy
  if (length === 0) return false
  const x = point.x - start.x, y = point.y - start.y
  const blend = clamp((x * dx + y * dy) / length, 0, 1)
  return (x - dx * blend) ** 2 + (y - dy * blend) ** 2 < LAND_BANK_LIMIT ** 2
}

/** Seed world cells so adjacent tiles share stamps even when their contour
 * lists differ. Search only the tile and the largest stamp's overhang. */
export function shorelineDetails(segments: readonly BankSegment[], tile: Pick<GroundTile, 'x' | 'y'>): readonly ShoreDetail[] {
  if (!segments.length) return []
  const x = tile.x * GROUND_TILE_SIZE, y = tile.y * GROUND_TILE_SIZE
  const left = Math.floor((x - DETAIL_REACH) / DETAIL_CELL_SIZE)
  const top = Math.floor((y - DETAIL_REACH) / DETAIL_CELL_SIZE)
  const right = Math.floor((x + GROUND_TILE_SIZE + DETAIL_REACH) / DETAIL_CELL_SIZE)
  const bottom = Math.floor((y + GROUND_TILE_SIZE + DETAIL_REACH) / DETAIL_CELL_SIZE)
  const details: ShoreDetail[] = []
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const random = createGroundTileRandom(Math.imul(column, 73856093) ^ Math.imul(row, 19349663), 0x74dc5)
      if (random() > 0.64) continue
      const position = { x: (column + random()) * DETAIL_CELL_SIZE, y: (row + random()) * DETAIL_CELL_SIZE }
      if (!segments.some(segment => nearContour(position, segment))) continue
      details.push({ ...position, radius: 1.6 + random() ** 2 * 5.4, angle: random() * Math.PI * 2, tuft: random() < 0.48 })
    }
  }
  return details
}

function ellipse(context: CanvasRenderingContext2D, x: number, y: number, radiusX: number, radiusY: number): void {
  context.beginPath()
  context.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
  context.fill()
}

function paintStone(context: CanvasRenderingContext2D, detail: ShoreDetail, colors: ShorelineDetailColors['stone']): void {
  const { radius } = detail
  context.rotate(detail.angle)
  context.fillStyle = colors[0]
  ellipse(context, 0.5, 0.7, radius * 1.1, radius * 0.62)
  context.fillStyle = colors[1]
  context.beginPath()
  context.moveTo(-radius, radius * 0.03)
  context.lineTo(-radius * 0.6, -radius * 0.49)
  context.lineTo(radius * 0.28, -radius * 0.58)
  context.lineTo(radius * 0.95, -radius * 0.27)
  context.lineTo(radius * 0.78, radius * 0.37)
  context.lineTo(-radius * 0.3, radius * 0.5)
  context.fill()
  context.fillStyle = colors[2]
  context.beginPath()
  context.moveTo(-radius, radius * 0.03)
  context.lineTo(-radius * 0.6, -radius * 0.49)
  context.lineTo(radius * 0.28, -radius * 0.58)
  context.lineTo(radius * 0.57, -radius * 0.36)
  context.lineTo(-radius * 0.42, -radius * 0.2)
  context.fill()
}

function paintReeds(context: CanvasRenderingContext2D, detail: ShoreDetail, colors: NonNullable<ShorelineDetailColors['reeds']>): void {
  const height = 4.6 + detail.radius * 0.7
  context.rotate(Math.sin(detail.angle) * 0.45)
  context.fillStyle = colors[0]
  ellipse(context, 0, 0.6, height * 0.46, height * 0.22)
  for (const [lean, length, color] of [
    [-0.67, 0.68, colors[0]], [-0.22, 1, colors[1]], [0.2, 0.88, colors[0]], [0.65, 0.73, colors[1]],
  ] as const) {
    context.fillStyle = color
    context.beginPath()
    context.moveTo(-lean, 0.6)
    context.quadraticCurveTo(lean * height * 0.3, -height * 0.48, lean * height, -height * length)
    context.quadraticCurveTo(lean * height * 0.54, -height * 0.44, 0.9 + lean, 0.4)
    context.fill()
  }
}

/** Set down the banks' small surface details before the opaque water pass.
 * Canonical water covers any part of a stamp that crosses the boundary. */
export function paintShorelineDetails(context: CanvasRenderingContext2D, segments: readonly BankSegment[], tile: GroundTile, colors: ShorelineDetailColors): void {
  for (const detail of shorelineDetails(segments, tile)) {
    context.save()
    context.translate(detail.x, detail.y)
    if (detail.tuft && colors.reeds) paintReeds(context, detail, colors.reeds)
    else paintStone(context, detail, colors.stone)
    context.restore()
  }
}
