import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'

const GRID = { columns: 4, rows: 2, cell: 32 } as const
export const GROUND_DIFFUSE_FIELD_SIZE = { width: GRID.columns * GRID.cell, height: GRID.rows * GRID.cell } as const
const RGBA = { stride: 4, max: 255 } as const
const HERMITE = { quadratic: 3, cubic: -2 } as const
interface Octave {
  readonly columns: number
  readonly rows: number
  readonly weight: number
  readonly salt: number
}
type DiffuseColor = readonly [red: number, green: number, blue: number, opacity: number]

interface NoiseLayer {
  readonly columns: number
  readonly rows: number
  readonly weight: number
  readonly values: readonly number[]
}

export function smoothDiffuse(fraction: number): number {
  return fraction * fraction * (HERMITE.quadratic + HERMITE.cubic * fraction)
}

function wrap(index: number, length: number): number {
  return (index % length + length) % length
}

export function mixDiffuse(a: number, b: number, fraction: number): number {
  return a + (b - a) * fraction
}

function periodicNoise(layer: NoiseLayer, u: number, v: number): number {
  const { columns, rows, values } = layer
  const x = u * columns, y = v * rows
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = smoothDiffuse(x - ix), fy = smoothDiffuse(y - iy)
  const value = (col: number, row: number) => values[wrap(row, rows) * columns + wrap(col, columns)] ?? 0
  return mixDiffuse(mixDiffuse(value(ix, iy), value(ix + 1, iy), fx),
    mixDiffuse(value(ix, iy + 1), value(ix + 1, iy + 1), fx), fy)
}

// Each tile owns both edge samples. Adjacent crops upscale to the exact same
// border value even when Canvas clamps filtering at the crop boundary.
function fieldCoordinate(pixel: number, size: number): number {
  return (Math.floor(pixel / GRID.cell) + pixel % GRID.cell / (GRID.cell - 1)) * GRID.cell / size
}

/** World-aligned diffuse color, not a shadow or a per-frame lighting pass. */
export function groundDiffusePixels(octaves: readonly Octave[], color: (noise: number) => DiffuseColor): Uint8ClampedArray {
  const { width, height } = GROUND_DIFFUSE_FIELD_SIZE
  const layers = octaves.map(octave => {
    const random = createGroundTileRandom(octave.columns, octave.salt)
    return { ...octave, values: Array.from({ length: octave.columns * octave.rows }, random) }
  })
  const pixels = new Uint8ClampedArray(width * height * RGBA.stride)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = fieldCoordinate(x, width), v = fieldCoordinate(y, height)
      const [r, g, b, opacity] = color(layers.reduce((sum, layer) => sum + layer.weight * periodicNoise(layer, u, v), 0))
      pixels.set([r, g, b, Math.round(opacity * RGBA.max)], (y * width + x) * RGBA.stride)
    }
  }
  return pixels
}

export function createGroundDiffuseMask(pixels: Uint8ClampedArray): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = GROUND_DIFFUSE_FIELD_SIZE.width
  canvas.height = GROUND_DIFFUSE_FIELD_SIZE.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not prepare diffuse ground field')
  const image = context.createImageData(canvas.width, canvas.height)
  image.data.set(pixels)
  context.putImageData(image, 0, 0)
  return canvas
}

export function drawGroundDiffuseMask(context: CanvasRenderingContext2D, mask: HTMLCanvasElement, frame: number, padding: number): void {
  const x = frame % GRID.columns * GRID.cell, y = Math.floor(frame / GRID.columns) * GRID.cell
  context.drawImage(mask, x, y, GRID.cell, GRID.cell, padding, padding, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
}
