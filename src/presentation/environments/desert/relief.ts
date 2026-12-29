import { WORLD_ELEVATION } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { createArtCanvas } from '../meadowBitmapArt'
import { desertSheet } from '../sceneryBitmapArt'
import type { ZoneItem } from '../zoneItem'
import { DESERT_FEATURES, type DesertFeature, isDesertFeature } from './catalog'
import { habitatShape } from './habitat'
import { DESERT_SHEETS } from './sheets'

const HALF = .5
// Relief is measured in hundredths of a stamp. On upper terraces the
// exposed shelf is taller. Buildings and palms keep their physical heights.
const HEIGHT = { mesa: 11, palm: 14, roadhouse: 5, hangar: 6, frontier: 5, paddock: 4, casino: 14 }
const SHELF = { rise: 2.6, low: .64, high: 1.33, max: 27, precision: 4 }
const SHADE = { day: .37, night: .28, moon: .62, contact: .38, soft: .45, cell: 64 }
const ROOF = { x: 0, y: -3, width: 86, height: 86 }
const LOT = { x: 0, y: 0, width: 100, height: 100 }
const masks = new WeakMap<HTMLImageElement, HTMLCanvasElement>()

/** A local plane intersects a ray at h / (1 / slopeLength + directional grade).
 * One height/gradient sample per winning landmark, only at plan time. */
export function castReach(item: ZoneItem, terrain: TerrainSurface): number {
  const { feature } = item
  if (!isDesertFeature(feature)) return 0
  const { height, gradient } = terrain.heightSampleAt(item)
  const { sunShadowDirection: sun, shadowLengthPerHeight: length } = WORLD_LIGHTING
  const grade = gradient.x * sun.x + gradient.y * sun.y
  const shelf = feature === 'mesa' ? SHELF.rise * height / WORLD_ELEVATION.levelHeight : 0
  const factor = 1 / clamp(1 + length * grade, 1 / SHELF.high, 1 / SHELF.low)
  const limit = feature === 'mesa' || feature === 'palm' || feature === 'casino' ? SHELF.max : HEIGHT.hangar * length * SHELF.high
  const reach = Math.min(limit, (HEIGHT[feature] + shelf) * length * factor)
  return Math.round(reach * SHELF.precision) / SHELF.precision
}

function silhouette(sheet: keyof typeof DESERT_SHEETS) {
  const image = desertSheet(sheet)
  const cached = masks.get(image)
  if (cached) return cached
  const { rows, columns } = DESERT_SHEETS[sheet]
  const { canvas, context } = createArtCanvas(columns * SHADE.cell, rows * SHADE.cell)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = '#120f20'
  context.fillRect(0, 0, canvas.width, canvas.height)
  masks.set(image, canvas)
  return canvas
}

function silhouetteShape(feature: DesertFeature, variant: number) {
  if (feature === 'mesa' || feature === 'palm') return habitatShape(feature, variant)
  return { ...(feature === 'casino' ? ROOF : LOT), turn: 0 }
}

export function castDesertShadow(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const { feature, variant, cast } = item
  if (!cast || !isDesertFeature(feature)) return
  const { sheet, offset } = DESERT_FEATURES[feature]
  const { columns } = DESERT_SHEETS[sheet]
  const source = silhouette(sheet)
  const { x, y, width, height, turn } = silhouetteShape(feature, variant)
  const { cell, soft, contact } = SHADE
  const slot = offset + variant
  const sun = WORLD_LIGHTING.sunShadowDirection
  const strength = night ? SHADE.night : SHADE.day
  const length = night ? cast * SHADE.moon : cast
  // Offset in world space before rotating the footprint. Shadow and art
  // can share one cutout regardless of building or camera orientation.
  for (const fraction of [contact, 1]) {
    ctx.save()
    ctx.translate(sun.x * length * fraction, sun.y * length * fraction)
    ctx.rotate(item.angle + turn)
    ctx.globalAlpha = fraction === 1 ? strength : strength * soft
    ctx.drawImage(source, slot % columns * cell, Math.floor(slot / columns) * cell, cell, cell,
      x - width * HALF, y - height * HALF, width, height)
    ctx.restore()
  }
}
