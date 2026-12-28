import type { GrassMaterial, TextureChunk, TexturePaint } from '@/domain/track/texturePaint'
import { grassPaintMaterial } from './grassPaintMaterials'
import { coverage, MASK_GRID, MASK_PADDING } from './texturePaintMasks'

const SWATCH = { width: 96, height: 26, sampleWidth: 384 }
const BORDER_SIDES = 2
const MASK_SIDE = MASK_GRID + BORDER_SIDES * MASK_PADDING
// Keep Phaser's standalone editor textures non-power-of-two to clamp at
// seams. Use discrete levels so adding a tile rarely resizes the layer.
const RESOLUTION = { large: 510, medium: 382, compact: 310, preview: 254, overview: 180 }
const EDITOR_LEVELS = [RESOLUTION.large, RESOLUTION.medium, RESOLUTION.compact]
const FLYOVER_LEVELS = [RESOLUTION.medium, RESOLUTION.preview, RESOLUTION.overview]
const RGBA = 4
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

export function textureSwatch(material: GrassMaterial) {
  const ctx = paintSurface(SWATCH.width)
  ctx.canvas.height = SWATCH.height
  ctx.canvas.setAttribute('aria-hidden', 'true')
  const height = SWATCH.sampleWidth * SWATCH.height / SWATCH.width
  ctx.drawImage(grassPaintMaterial(material, false), 0, 0, SWATCH.sampleWidth, height, 0, 0, SWATCH.width, SWATCH.height)
  return ctx.canvas
}

// A bounded pair of scratch canvases serves every tile. Composite the
// independently filtered, premultiplied contributions on transparent black.
let scratch: { mask: CanvasRenderingContext2D; layer: CanvasRenderingContext2D } | undefined
export function paintTextureChunk(
  ctx: CanvasRenderingContext2D, chunk: TextureChunk, size: number, night = false, paint: TexturePaint = [chunk],
) {
  scratch ??= { mask: paintSurface(MASK_SIDE), layer: paintSurface(size) }
  const { mask, layer } = scratch
  if (layer.canvas.width !== size) layer.canvas.width = layer.canvas.height = size
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const [id, image] of coverage(chunk, paint)) {
    mask.putImageData(image, 0, 0)
    layer.globalCompositeOperation = 'copy'
    layer.drawImage(grassPaintMaterial(id, !night), 0, 0, size, size)
    if (night) {
      layer.globalCompositeOperation = 'multiply'
      layer.fillStyle = '#526696'
      layer.fillRect(0, 0, size, size)
    }
    layer.globalCompositeOperation = 'destination-in'
    const pad = size * MASK_PADDING / MASK_GRID
    layer.drawImage(mask.canvas, -pad, -pad, size + BORDER_SIDES * pad, size + BORDER_SIDES * pad)
    ctx.drawImage(layer.canvas, 0, 0)
  }
  ctx.restore()
}
