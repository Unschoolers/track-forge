import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { createGroundTileRandom, GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import { colorFromHex } from './bitmapTerrainPalette'
import { shorelineVariation } from './shorelineMaterials'
import type { BankSegment } from './terrainBitmapPrimitives'

export interface ShorelineDetailColors {
  readonly stone: readonly [shadow: string, face: string, light: string]
  readonly reeds?: readonly [dark: string, light: string]
  readonly frost?: boolean
}

interface ShoreDetail extends Vector2 {
  readonly radius: number
  readonly angle: number
  readonly tuft: boolean
}

const DETAIL_CELL_SIZE = 11
const DETAIL_REACH = 14
const LAND_BANK_LIMIT = 7
const WINTER_BANK_LIMIT = 5
const LAND_DETAIL_DENSITY = { sparse: 0.30, patch: 0.54, frost: 0.42 }

function nearContour(point: Vector2, { start, end }: BankSegment, limit: number): boolean {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = dx * dx + dy * dy
  if (length === 0) return false
  const x = point.x - start.x, y = point.y - start.y
  const blend = clamp((x * dx + y * dy) / length, 0, 1)
  return (x - dx * blend) ** 2 + (y - dy * blend) ** 2 < limit ** 2
}

function detailAt(column: number, row: number, segments: readonly BankSegment[], frost: boolean): ShoreDetail | undefined {
  const random = createGroundTileRandom(Math.imul(column, 73856093) ^ Math.imul(row, 19349663), 0x74dc5)
  if (random() > 0.76) return undefined
  const position = { x: (column + random()) * DETAIL_CELL_SIZE, y: (row + random()) * DETAIL_CELL_SIZE }
  const limit = frost ? WINTER_BANK_LIMIT : LAND_BANK_LIMIT
  if (!segments.some(segment => nearContour(position, segment, limit))) return undefined
  const grain = random()
  const patch = shorelineVariation(position.x, position.y)
  const density = frost ? LAND_DETAIL_DENSITY.frost * (1 + patch) : LAND_DETAIL_DENSITY.sparse + patch * patch * LAND_DETAIL_DENSITY.patch
  if (grain > density) return undefined
  const radius = frost ? 1.8 + grain * 6.3 : 2.2 + grain ** 1.4 * 5.7
  return { ...position, radius, angle: random() * Math.PI * 2, tuft: random() < 0.32 }
}

/** Seed world cells so adjacent tiles share stamps even when their contour
 * lists differ. Search only the tile and the largest stamp's overhang. */
export function shorelineDetails(segments: readonly BankSegment[], tile: Pick<GroundTile, 'x' | 'y'>, frost = false): readonly ShoreDetail[] {
  if (!segments.length) return []
  const x = tile.x * GROUND_TILE_SIZE, y = tile.y * GROUND_TILE_SIZE
  const left = Math.floor((x - DETAIL_REACH) / DETAIL_CELL_SIZE)
  const top = Math.floor((y - DETAIL_REACH) / DETAIL_CELL_SIZE)
  const right = Math.floor((x + GROUND_TILE_SIZE + DETAIL_REACH) / DETAIL_CELL_SIZE)
  const bottom = Math.floor((y + GROUND_TILE_SIZE + DETAIL_REACH) / DETAIL_CELL_SIZE)
  const details: ShoreDetail[] = []
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const detail = detailAt(column, row, segments, frost)
      if (detail) details.push(detail)
    }
  }
  return details
}

function ellipse(context: CanvasRenderingContext2D, x: number, y: number, radiusX: number, radiusY: number): void {
  context.beginPath()
  context.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
  context.fill()
}

function paintStone(context: CanvasRenderingContext2D, detail: ShoreDetail, { stone: colors, frost }: ShorelineDetailColors): void {
  const { radius } = detail
  context.rotate(detail.angle)
  context.fillStyle = colors[0]
  ellipse(context, 1.05, 2.2, radius * 1.25, radius * 0.83)
  ellipse(context, 0.8, 1.7, radius * 1.13, radius * 0.66)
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
  context.globalAlpha = frost ? 0.66 : 0.74
  context.beginPath()
  context.moveTo(-radius, radius * 0.03)
  context.lineTo(-radius * 0.6, -radius * 0.49)
  context.lineTo(radius * 0.28, -radius * 0.58)
  context.lineTo(radius * 0.57, -radius * 0.36)
  context.lineTo(-radius * 0.42, -radius * 0.2)
  context.fill()
  context.globalAlpha = frost ? 0.27 : 0.34
  context.beginPath()
  context.moveTo(radius * 0.4, radius * 0.17)
  context.lineTo(radius * 0.78, radius * 0.37)
  context.lineTo(-radius * 0.3, radius * 0.5)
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

/** Stone relief and reeds straddle the edge of the shallow bank. */
export function paintShorelineDetails(context: CanvasRenderingContext2D, segments: readonly BankSegment[], tile: GroundTile, colors: ShorelineDetailColors): void {
  for (const detail of shorelineDetails(segments, tile, colors.frost)) {
    context.save()
    context.translate(detail.x, detail.y)
    if (detail.tuft && colors.reeds) paintReeds(context, detail, colors.reeds)
    else paintStone(context, detail, colors)
    context.restore()
  }
}

type RimColor = readonly [number, number, number]
interface RimFinish {
  readonly base: RimColor
  readonly edge: RimColor
  readonly shadow: RimColor
  readonly width: number
  readonly jointSpacing: number
  readonly jointStrength: number
}

const FROST_EDGE = { day: colorFromHex('#eff8ff'), night: colorFromHex('#a3bad2') }
const BUILT_RIMS = {
  cityscape: {
    day: { base: colorFromHex('#959d99'), edge: colorFromHex('#c6ccc3'), shadow: colorFromHex('#414b4f'), width: 7, jointSpacing: 24, jointStrength: 0.57 },
    night: { base: colorFromHex('#4d5f6f'), edge: colorFromHex('#78919a'), shadow: colorFromHex('#192836'), width: 7, jointSpacing: 24, jointStrength: 0.57 },
  },
  'kids-room': {
    day: { base: colorFromHex('#37a6ae'), edge: colorFromHex('#9be6cb'), shadow: colorFromHex('#0f4965'), width: 9, jointSpacing: 34, jointStrength: 0.52 },
    night: { base: colorFromHex('#356ca0'), edge: colorFromHex('#84c9ce'), shadow: colorFromHex('#19225b'), width: 9, jointSpacing: 34, jointStrength: 0.52 },
  },
} as const satisfies Record<'cityscape' | 'kids-room', Record<'day' | 'night', RimFinish>>

/** Round the coping over the water boundary. The same grooves continue
 * across both sides of an atlas seam because they use world coordinates. */
export function builtRimWriter(data: Uint8ClampedArray, environment: TrackEnvironmentId, { night, snow }: { night: boolean; snow: boolean }, along: Float32Array) {
  if (environment === 'grass' || environment === 'desert') return undefined
  const finish: RimFinish = BUILT_RIMS[environment][night ? 'night' : 'day']
  const frost = night ? FROST_EDGE.night : FROST_EDGE.day
  const edge = snow ? frost : finish.edge
  return (offset: number, distance: number, variation: number): void => {
    if (distance >= finish.width + 2) return
    const band = distance / finish.width
    const center = clamp(1 - band * band * 1.35, 0, 1)
    const outer = clamp((band - .73) * 5, 0, 1)
    const phase = (along[offset / 4] ?? 0) / finish.jointSpacing
    const joint = clamp(1 - Math.abs(phase - Math.round(phase)) * 16, 0, 1) * finish.jointStrength
    const highlight = center * (0.52 + variation * .25)
    const recess = Math.max(joint, outer)
    for (let channel = 0; channel < 3; channel++) {
      const base = finish.base[channel] ?? 0
      const lit = base + ((edge[channel] ?? 0) - base) * highlight
      data[offset + channel] = lit + ((finish.shadow[channel] ?? 0) - lit) * recess
    }
    data[offset + 3] = 255 * clamp((finish.width + 2 - distance) / 2, 0, 1)
  }
}
