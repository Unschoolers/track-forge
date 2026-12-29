import { gradeDayGround } from './daylightMaterials'
import { NIGHT_LIGHTING } from '../nightLighting'
import { paintNightSky } from './kidsRoom/nightSky'
import { groundTileVariant, GROUND_TILE_SIZE } from './groundTexture'
import { drawCityParking } from './cityParkingWear'
import { type GrassMaterial, PAINT_TILE_SIZE, type TextureChunk, type TexturePaint } from '@/domain/track/texturePaint'
import { environmentPaintMaterial } from './grassPaintMaterials'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { coverage, MASK_GRID, MASK_PADDING } from './texturePaintMasks'
import { paintMeadowBrush, type PaintRegion } from './meadow/brushFinish'

const CITY_ASPHALT = 2
const SWATCH = { width: 96, height: 26, sampleWidth: 384 }
const SWATCH_ORIGIN = { x: 0, y: 0 }
const BORDER_SIDES = 2
const MASK_SIDE = MASK_GRID + BORDER_SIDES * MASK_PADDING
// Keep Phaser's standalone editor textures non-power-of-two to clamp at
// seams. Use discrete levels so adding a tile rarely resizes the layer.
const RESOLUTION = { large: 510, medium: 382, compact: 310, preview: 254, overview: 180 }
const EDITOR_LEVELS = [RESOLUTION.large, RESOLUTION.medium, RESOLUTION.compact]
const FLYOVER_LEVELS = [RESOLUTION.medium, RESOLUTION.preview, RESOLUTION.overview]
const RGBA = 4
const ALPHA = RGBA - 1
const KIB = 1024
const MIB = KIB * KIB
const LAYER_MIB = { editor: 48, flyover: 16 }
const EDITOR_PAINT_BYTES = LAYER_MIB.editor * MIB
const FLYOVER_PAINT_BYTES = LAYER_MIB.flyover * MIB

export function paintTileResolution(count: number, flyover = false): number {
  const sizes = flyover ? FLYOVER_LEVELS : EDITOR_LEVELS
  const budget = flyover ? FLYOVER_PAINT_BYTES : EDITOR_PAINT_BYTES
  for (const size of sizes) if (count * size * size * RGBA <= budget) return size
  throw new RangeError('Paint exceeds the ground texture budget')
}

export function paintSurface(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Texture painting requires a 2D canvas')
  return context
}

export function textureSwatch(material: GrassMaterial, environment: TrackEnvironmentId = 'grass') {
  const ctx = paintSurface(SWATCH.width)
  ctx.canvas.height = SWATCH.height
  ctx.canvas.setAttribute('aria-hidden', 'true')
  const height = SWATCH.sampleWidth * SWATCH.height / SWATCH.width
  const diffuse = environmentPaintMaterial(material, false, environment)
  if (environment === 'grass') {
    const scale = SWATCH.width * diffuse.width / (SWATCH.sampleWidth * PAINT_TILE_SIZE)
    const region = { ...SWATCH_ORIGIN, width: SWATCH.width, height: SWATCH.height }
    paintMeadowBrush(ctx, diffuse, material, SWATCH_ORIGIN, { scale, region })
  } else ctx.drawImage(diffuse, 0, 0, SWATCH.sampleWidth, height, 0, 0, SWATCH.width, SWATCH.height)
  return ctx.canvas
}

// Keep one transparent mask texel beyond the occupied samples. Clipping
// changes only the work area. Scaling and UVs stay aligned to the full tile.
export function paintMaskBounds(pixels: Uint8ClampedArray, size: number) {
  let left = MASK_SIDE, top = MASK_SIDE, right = -1, bottom = -1
  for (let y = 0; y < MASK_SIDE; y++) {
    // Only the outermost nonzero samples can enlarge the clipping rectangle.
    const row = y * MASK_SIDE * RGBA + ALPHA
    let first = 0
    while (first < MASK_SIDE && !pixels[row + first * RGBA]) first++
    if (first === MASK_SIDE) continue
    let last = MASK_SIDE - 1
    while (last > first && !pixels[row + last * RGBA]) last--
    left = Math.min(left, first)
    right = Math.max(right, last)
    top = Math.min(top, y)
    bottom = y
  }
  if (right < left) return undefined
  const scale = size / MASK_GRID
  const start = (v: number) => Math.max(0, Math.floor((v - MASK_PADDING - 1) * scale))
  const end = (v: number) => Math.min(size, Math.ceil((v - MASK_PADDING + 1) * scale))
  const x = start(left)
  const y = start(top)
  return { x, y, width: end(right + 1) - x, height: end(bottom + 1) - y }
}

let scratch: { mask: CanvasRenderingContext2D; layer: CanvasRenderingContext2D } | undefined

function lightPaintAtNight(ctx: CanvasRenderingContext2D, chunk: TextureChunk, size: number, environment: TrackEnvironmentId) {
  const dunes = environment === 'desert'
  ctx.globalCompositeOperation = dunes ? 'source-atop' : 'multiply'
  ctx.fillStyle = dunes ? NIGHT_LIGHTING.desert.groundTint : '#526696'
  ctx.fillRect(0, 0, size, size)
  if (environment !== 'kids-room') return
  ctx.save()
  ctx.scale(size / GROUND_TILE_SIZE, size / GROUND_TILE_SIZE)
  paintNightSky(ctx, groundTileVariant(chunk.x, chunk.y))
  ctx.restore()
}

function drawMaterial(
  layer: CanvasRenderingContext2D, chunk: TextureChunk, id: GrassMaterial, region: PaintRegion,
  { environment, night }: { environment: TrackEnvironmentId; night: boolean },
): void {
  const size = layer.canvas.width
  const material = environmentPaintMaterial(id, !night, environment)
  // Opaque City images cover the entire clip. Avoid an extra clear for each layer.
  layer.globalCompositeOperation = environment === 'cityscape' ? 'source-over' : 'copy'
  if (environment === 'grass') paintMeadowBrush(layer, material, id, chunk, { scale: size / PAINT_TILE_SIZE, region, night })
  else if (environment === 'cityscape' && id === CITY_ASPHALT) drawCityParking(layer, material, chunk, size)
  else layer.drawImage(material, 0, 0, size, size)
  if (night) lightPaintAtNight(layer, chunk, size, environment)
  else if (environment === 'desert') gradeDayGround(layer, environment)
}

// Start on the caller's cleared tile. Each subsequent contribution needs
// its own mask before we add its premultiplied color to the accumulated tile.
export function paintTextureChunk(
  ctx: CanvasRenderingContext2D, chunk: TextureChunk, size: number, night = false, options: { paint?: TexturePaint; environment?: TrackEnvironmentId } = {},
) {
  const { paint = [chunk], environment = 'grass' } = options
  scratch ??= { mask: paintSurface(MASK_SIDE), layer: paintSurface(size) }
  const { mask, layer: mix } = scratch
  let first = true
  if (mix.canvas.width !== size) mix.canvas.width = mix.canvas.height = size
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const [id, image] of coverage(chunk, paint, environment)) {
    const region = paintMaskBounds(image.data, size)
    if (!region) continue
    const { x, y, width, height } = region
    mask.putImageData(image, 0, 0)
    const layer = first ? ctx : mix
    layer.save()
    layer.beginPath()
    layer.rect(x, y, width, height)
    layer.clip()
    drawMaterial(layer, chunk, id, region, { environment, night })
    layer.globalCompositeOperation = 'destination-in'
    const pad = size * MASK_PADDING / MASK_GRID
    layer.drawImage(mask.canvas, -pad, -pad, size + BORDER_SIDES * pad, size + BORDER_SIDES * pad)
    layer.restore()
    if (!first) ctx.drawImage(layer.canvas, x, y, width, height, x, y, width, height)
    first = false
  }
  ctx.restore()
}
