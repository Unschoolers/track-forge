import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import { createCityPavingWear } from './cityPavingWear'
import { createMeadowGroundTone } from './meadowGroundTone'
import { drawGroundDiffuseMask } from './groundDiffuseField'

const ROWS = 2
const COLUMNS = 4
const LIGHT_TEXEL_SIZE = 2
const CELL = GROUND_TILE_SIZE / LIGHT_TEXEL_SIZE
const MASK_WIDTH = COLUMNS * CELL
const GUTTER = 2
const MASK_HEIGHT = ROWS * CELL + GUTTER + GUTTER
const STRIP_HEIGHT = 1024
const STRIP_WIDTH = 128

const INDEX = { grass: 0, desert: 1, cityscape: 2, 'kids-room': 3 } satisfies Record<TrackEnvironmentId, number>
// Meadow and cityscape use actual scenery shadows, not invented canopy or
// building shadows. Keep indoor window light secondary to prop shadows.
const FIELD_STRENGTH = { grass: 0, desert: 1, cityscape: 0, 'kids-room': .55 } satisfies Record<TrackEnvironmentId, number>

export interface DaylightArt {
  readonly light: HTMLImageElement
  readonly row: number
  readonly strength: number
  readonly shoulder: HTMLCanvasElement
  readonly groundDiffuse?: HTMLCanvasElement
}

export function validateDaylightSheets(light: HTMLImageElement, strips: HTMLImageElement): void {
  const count = Object.keys(INDEX).length
  if (light.naturalWidth !== MASK_WIDTH || light.naturalHeight !== MASK_HEIGHT * count ||
    strips.naturalWidth !== STRIP_WIDTH * count || strips.naturalHeight !== STRIP_HEIGHT) {
    throw new Error('Unexpected daylight material sheet dimensions')
  }
}

export function daylightArt(environment: TrackEnvironmentId, light: HTMLImageElement, strips: HTMLImageElement): DaylightArt {
  validateDaylightSheets(light, strips)
  const row = INDEX[environment]
  const shoulder = document.createElement('canvas')
  shoulder.width = STRIP_WIDTH
  shoulder.height = STRIP_HEIGHT
  const context = shoulder.getContext('2d')
  if (!context) throw new Error('Could not prepare road shoulders')
  context.drawImage(strips, row * STRIP_WIDTH, 0, STRIP_WIDTH, STRIP_HEIGHT, 0, 0, STRIP_WIDTH, STRIP_HEIGHT)
  return { light, row, strength: FIELD_STRENGTH[environment], shoulder,
    ...(environment === 'grass' ? { groundDiffuse: createMeadowGroundTone() } : {}),
    ...(environment === 'cityscape' ? { groundDiffuse: createCityPavingWear() } : {}),
  }
}

// Reuse the eight cached ground overlays as a continuous 4 × 2 light field.
// Night retains the patch hash. Euclidean wrapping keeps negative tiles aligned.
export function groundFrame(tile: GroundTile, night: boolean): number {
  if (night) return tile.variant
  const column = (tile.x % COLUMNS + COLUMNS) % COLUMNS
  const row = (tile.y % ROWS + ROWS) % ROWS
  return row * COLUMNS + column
}

function drawLight(context: CanvasRenderingContext2D, art: DaylightArt, frame: number, x: number, y: number): void {
  const sx = frame % COLUMNS * CELL
  const sy = GUTTER + art.row * MASK_HEIGHT + Math.floor(frame / COLUMNS) * CELL
  context.drawImage(art.light, sx, sy, CELL, CELL, x, y, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
}

export function lightGround(context: CanvasRenderingContext2D, art: DaylightArt, frame: number, padding: number): void {
  if (art.groundDiffuse) {
    drawGroundDiffuseMask(context, art.groundDiffuse, frame, padding)
    return
  }
  if (!art.strength) return
  context.save()
  context.globalAlpha *= art.strength
  drawLight(context, art, frame, padding, padding)
  context.restore()
}

/** Match Meadow's diffuse field across ground and raised terrain. The caller
 * bakes a world-space hill tile; snow exits before this paint and night has no
 * daylight artwork. Cliff/slope detail is composited separately. */
export function lightMeadowPlateau(context: CanvasRenderingContext2D, art: DaylightArt | undefined, tile: GroundTile): void {
  if (art?.row !== INDEX.grass || !art.groundDiffuse) return
  context.save()
  context.translate(tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
  lightGround(context, art, groundFrame(tile, false), 0)
  context.restore()
}

/** Match the ground phase but only tint pixels that the material already covers. */
export function lightSurface(context: CanvasRenderingContext2D, art: DaylightArt, tile: GroundTile): void {
  if (!art.strength) return
  context.save()
  context.globalCompositeOperation = 'source-atop'
  context.globalAlpha = .78 * art.strength
  drawLight(context, art, groundFrame(tile, false), tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
  context.restore()
}
