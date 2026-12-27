import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'

const GRID = { columns: 4, rows: 2, cell: 32 } as const
export const CITY_PAVING_WEAR_SIZE = { width: GRID.columns * GRID.cell, height: GRID.rows * GRID.cell } as const
const STONE = { red: 89, green: 83, blue: 75, minOpacity: .025, maxOpacity: .21 } as const
const RGBA = { stride: 4, max: 255 } as const
const HERMITE = { quadratic: 3, cubic: -2 } as const
const OCTAVES = [
  { columns: 4, rows: 2, weight: .58, salt: 0xc171 },
  { columns: 8, rows: 4, weight: .29, salt: 0xc172 },
  { columns: 20, rows: 10, weight: .13, salt: 0xc173 },
] as const

interface NoiseLayer {
  readonly columns: number
  readonly rows: number
  readonly weight: number
  readonly values: readonly number[]
}

function smooth(fraction: number): number {
  return fraction * fraction * (HERMITE.quadratic + HERMITE.cubic * fraction)
}

function wrap(index: number, length: number): number {
  return (index % length + length) % length
}

function interpolate(a: number, b: number, fraction: number): number {
  return a + (b - a) * fraction
}

function periodicNoise(layer: NoiseLayer, u: number, v: number): number {
  const { columns, rows, values } = layer
  const x = u * columns, y = v * rows
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = smooth(x - ix), fy = smooth(y - iy)
  const value = (col: number, row: number) => values[wrap(row, rows) * columns + wrap(col, columns)] ?? 0
  return interpolate(interpolate(value(ix, iy), value(ix + 1, iy), fx),
    interpolate(value(ix, iy + 1), value(ix + 1, iy + 1), fx), fy)
}

// Each tile owns both edge samples. Adjacent crops upscale to the exact same
// border value even when Canvas clamps filtering at the crop boundary.
function fieldCoordinate(pixel: number, size: number): number {
  return (Math.floor(pixel / GRID.cell) + pixel % GRID.cell / (GRID.cell - 1)) * GRID.cell / size
}

/** Bake diffuse paving wear, not projected shadows. The small periodic field
 * is shared by the existing eight world-aligned ground frames. */
export function cityPavingWearPixels(): Uint8ClampedArray {
  const { width, height } = CITY_PAVING_WEAR_SIZE
  const layers = OCTAVES.map(octave => {
    const random = createGroundTileRandom(octave.columns, octave.salt)
    return { ...octave, values: Array.from({ length: octave.columns * octave.rows }, random) }
  })
  const pixels = new Uint8ClampedArray(width * height * RGBA.stride)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = fieldCoordinate(x, width), v = fieldCoordinate(y, height)
      const wear = layers.reduce((sum, layer) => sum + layer.weight * periodicNoise(layer, u, v), 0)
      const alpha = interpolate(STONE.minOpacity, STONE.maxOpacity, smooth(wear))
      pixels.set([STONE.red, STONE.green, STONE.blue, Math.round(alpha * RGBA.max)], (y * width + x) * RGBA.stride)
    }
  }
  return pixels
}

export function createCityPavingWear(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = CITY_PAVING_WEAR_SIZE.width
  canvas.height = CITY_PAVING_WEAR_SIZE.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not prepare city paving wear')
  const image = context.createImageData(canvas.width, canvas.height)
  image.data.set(cityPavingWearPixels())
  context.putImageData(image, 0, 0)
  return canvas
}

export function drawCityPavingWear(context: CanvasRenderingContext2D, mask: HTMLCanvasElement, frame: number, padding: number): void {
  const x = frame % GRID.columns * GRID.cell, y = Math.floor(frame / GRID.columns) * GRID.cell
  context.drawImage(mask, x, y, GRID.cell, GRID.cell, padding, padding, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
}
