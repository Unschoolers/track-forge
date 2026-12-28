import { GRASS_MATERIALS, COVERAGE_BITS, MAX_COVERAGE, type GrassMaterial, PAINT_ALPHABET, PAINT_GRID, type TextureChunk, type TexturePaint } from '@/domain/track/texturePaint'
import { createGroundTileRandom } from './groundTexture'

const GUTTERS = 2
const STRIDE = PAINT_GRID + GUTTERS
const NEIGHBORHOOD = 3

const CENTER = 4
const RGBA = 4
const ALPHA = 3
const OPAQUE = 255
const TEXTURE_SALT = 557
const GRAIN = { coarse: 21, fine: 10, speckle: 32, midpoint: .5, blue: .72, broad: 2, narrow: 7, warp: 3 }
const DETAIL = { midpoint: .55, highlight: 26, shadow: -18, spread: 2 }
const SWATCH = { width: 96, height: 26 }
const MATERIAL_ART = {
  0: { red: 188, green: 161, blue: 78, count: 3940, length: 2, range: 5, contrast: 60, blade: true },
  1: { red: 134, green: 88, blue: 53, count: 2210, length: 1, range: 3, contrast: 60, blade: false },
  2: { red: 143, green: 139, blue: 127, count: 5090, length: 1, range: 3, contrast: 96, blade: false },
} satisfies Record<GrassMaterial, MaterialArt>
interface MaterialArt {
  red: number
  green: number
  blue: number
  count: number
  length: number
  range: number
  contrast: number
  blade: boolean
}
const FULL_TURN = Math.PI + Math.PI
// Non-power-of-two forces Phaser WebGL to clamp edges. REPEAT would bleed the
// opposite side of each tile into the seam. 128 tiles use 15.125 MiB of RGBA.
export const PAINT_TILE_RESOLUTION = 176
const TILE = PAINT_TILE_RESOLUTION
const swatches = new Map<number, HTMLCanvasElement>()

function surface(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Texture painting requires a 2D canvas')
  return ctx
}

function grain(x: number, y: number, frequency: number) {
  const u = x * FULL_TURN * frequency / TILE
  const v = y * FULL_TURN * frequency / TILE
  return Math.sin(u + Math.cos(v * GRAIN.broad)) * Math.cos(v + Math.sin(u * GRAIN.warp))
}

function materialTile(material: GrassMaterial) {
  const cached = swatches.get(material)
  if (cached) return cached
  const ctx = surface(TILE)
  const image = ctx.createImageData(TILE, TILE)
  const random = createGroundTileRandom(material, TEXTURE_SALT)
  const art = MATERIAL_ART[material]
  for (let i = 0; i < TILE * TILE; i++) {
    const x = i % TILE
    const y = Math.floor(i / TILE)
    const tone = GRAIN.coarse * grain(x, y, GRAIN.broad) + GRAIN.fine * grain(x, y, GRAIN.narrow) + GRAIN.speckle * (random() - GRAIN.midpoint)
    image.data.set([art.red + tone, art.green + tone, art.blue + tone * GRAIN.blue, OPAQUE], i * RGBA)
  }
  addDetail(image, art, random)
  ctx.putImageData(image, 0, 0)
  swatches.set(material, ctx.canvas)
  return ctx.canvas
}

function addDetail(image: ImageData, art: MaterialArt, random: () => number) {
  for (let n = 0; n < art.count; n++) {
    const x = Math.floor(random() * TILE)
    const y = Math.floor(random() * TILE)
    const length = art.length + Math.floor(random() * art.range)
    const dx = random() * DETAIL.spread - 1
    const tone = (random() - DETAIL.midpoint) * art.contrast
    for (let k = 0; k < length; k++) {
      const u = x + Math.round(dx * k)
      const v = y + k
      tint(image, u, v, tone)
      if (!art.blade) tint(image, u + 1, v, tone + (k === 0 ? DETAIL.highlight : DETAIL.shadow))
    }
  }
}

function tint(image: ImageData, x: number, y: number, tone: number) {
  const offset = ((y % TILE) * TILE + (x + TILE) % TILE) * RGBA
  for (let c = offset; c < offset + ALPHA; c++) image.data[c] = (image.data[c] ?? 0) + tone
}

export function textureSwatch(material: GrassMaterial) {
  const ctx = surface(SWATCH.width)
  ctx.canvas.height = SWATCH.height
  ctx.canvas.setAttribute('aria-hidden', 'true')
  ctx.drawImage(materialTile(material), 0, 0)
  return ctx.canvas
}

// Only the facing sample on a neighbor contributes to bilinear filtering.
function border(neighbor: TextureChunk, dx: number, dy: number) {
  const x = dx === -1 ? PAINT_GRID - 1 : 0
  const y = dy === -1 ? PAINT_GRID - 1 : 0
  const start = y * PAINT_GRID + x
  if (dx === 0) return neighbor.data.slice(start, start + PAINT_GRID)
  if (dy !== 0) return neighbor.data.charAt(start)
  let column = ''
  for (let i = x; i < neighbor.data.length; i += PAINT_GRID) column += neighbor.data.charAt(i)
  return column
}

export function textureChunkCacheKey(chunk: TextureChunk, paint: TexturePaint) {
  const parts = Array<string>(NEIGHBORHOOD * NEIGHBORHOOD).fill('')
  for (const neighbor of paint) {
    const dx = neighbor.x - chunk.x
    const dy = neighbor.y - chunk.y
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue
    parts[CENTER + dx + NEIGHBORHOOD * dy] = dx || dy ? border(neighbor, dx, dy) : chunk.data
  }
  return parts.join(':')
}

function copyMask(masks: Map<GrassMaterial, ImageData>, neighbor: TextureChunk, dx: number, dy: number) {
  for (let y = Math.max(0, dy); y < Math.min(STRIDE, dy + PAINT_GRID); y++) {
    for (let x = Math.max(0, dx); x < Math.min(STRIDE, dx + PAINT_GRID); x++) {
      const code = PAINT_ALPHABET.indexOf(neighbor.data.charAt((y - dy) * PAINT_GRID + x - dx))
      if (code <= 0) continue
      const id = GRASS_MATERIALS[code >> COVERAGE_BITS]?.id
      if (id === undefined) continue
      let mask = masks.get(id)
      if (!mask) {
        mask = new ImageData(STRIDE, STRIDE)
        masks.set(id, mask)
      }
      mask.data[(y * STRIDE + x) * RGBA + ALPHA] = (code & MAX_COVERAGE) * (OPAQUE / MAX_COVERAGE)
    }
  }
}

function coverage(chunk: TextureChunk, paint: TexturePaint) {
  const masks = new Map<GrassMaterial, ImageData>()
  for (const neighbor of paint) {
    const dx = (neighbor.x - chunk.x) * PAINT_GRID + 1
    const dy = (neighbor.y - chunk.y) * PAINT_GRID + 1
    if (dx >= STRIDE || dy >= STRIDE || dx <= -PAINT_GRID || dy <= -PAINT_GRID) continue
    copyMask(masks, neighbor, dx, dy)
  }
  return masks
}

// Reuse bounded scratch canvases. A one-sample gutter lets the browser interpolate
// across tile edges. Add premultiplied contributions so two opaque materials meet
// without a stripe of background grass between them.
let scratch: { mask: CanvasRenderingContext2D; layer: CanvasRenderingContext2D } | undefined
export function paintTextureChunk(
  ctx: CanvasRenderingContext2D, chunk: TextureChunk, size: number, night = false, paint: TexturePaint = [chunk],
) {
  scratch ??= { mask: surface(STRIDE), layer: surface(TILE) }
  const { mask, layer } = scratch
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const [id, image] of coverage(chunk, paint)) {
    mask.putImageData(image, 0, 0)
    layer.globalCompositeOperation = 'copy'
    layer.drawImage(materialTile(id), 0, 0)
    if (night) {
      layer.globalCompositeOperation = 'multiply'
      layer.fillStyle = '#526696'
      layer.fillRect(0, 0, TILE, TILE)
    }
    layer.globalCompositeOperation = 'destination-in'
    const pad = TILE / PAINT_GRID
    layer.drawImage(mask.canvas, -pad, -pad, TILE + GUTTERS * pad, TILE + GUTTERS * pad)
    ctx.drawImage(layer.canvas, 0, 0, size, size)
  }
  ctx.restore()
}
