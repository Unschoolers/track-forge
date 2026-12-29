import { GROUND_TILE_SIZE } from './groundTexture'
import type { Vector2 } from '@/domain/model'
import type { TerrainTriangle } from '@/phaser/rendering/terrainTopology'

export type BankSegment = { readonly start: Vector2; readonly end: Vector2 }
export const WATER_BANK_RADIUS = 13
export const WATER_SHALLOW_RADIUS = 32

export type ElevationFace =
  | { readonly kind: 'hill-mask'; readonly triangle: TerrainTriangle; readonly level: number }
  | { readonly kind: 'slope'; readonly triangle: TerrainTriangle; readonly shade: number; readonly height: number; readonly level: number }

export type TerrainBitmapItem =
  | { readonly kind: 'bank'; readonly segment: BankSegment }
  | { readonly kind: 'cliff-shore'; readonly segment: BankSegment }
  | { readonly kind: 'hill-bank'; readonly segment: BankSegment }
  | { readonly kind: 'hill-upper-bank'; readonly segment: BankSegment }
  | { readonly kind: 'water'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-shadow'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-upper-shadow'; readonly triangle: TerrainTriangle }
  | { readonly kind: 'hill-upper-ground-shadow'; readonly triangle: TerrainTriangle }
  | ElevationFace

export function repeatPattern(context: Pick<CanvasRenderingContext2D, 'createPattern'>, source: HTMLCanvasElement): CanvasPattern {
  const pattern = context.createPattern(source, 'repeat')
  if (!pattern) throw new Error('Could not create a repeating Meadow material')
  return pattern
}

/** Keep the repeat period fixed when the source has two texels per world unit. */
export function terrainPattern(context: Pick<CanvasRenderingContext2D, 'createPattern'>, source: HTMLCanvasElement): CanvasPattern {
  const pattern = repeatPattern(context, source)
  const scale = GROUND_TILE_SIZE / source.width
  if (scale !== 1) pattern.setTransform({ a: scale, d: scale })
  return pattern
}

export function appendTriangle(context: CanvasRenderingContext2D, [a, b, c]: TerrainTriangle): void {
  context.moveTo(a.x, a.y)
  context.lineTo(b.x, b.y)
  context.lineTo(c.x, c.y)
  context.closePath()
}

export function appendBankSegment(context: CanvasRenderingContext2D, { start, end }: BankSegment): void {
  context.moveTo(start.x, start.y)
  context.lineTo(end.x, end.y)
}

export function paintHillContact(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[]): void {
  context.beginPath()
  for (const item of items) {
    if (item.kind !== 'hill-bank') continue
    appendBankSegment(context, item.segment)
  }
  context.strokeStyle = '#15202a'
  context.lineWidth = 12
  context.lineCap = 'round'
  context.globalAlpha = 0.055
  context.stroke()
  context.globalAlpha = 1
}
