/** Three deterministic, smoothly joined variations of a seamless road swatch.
 * Keep the longitudinal grain direction: mirror/offset, never rotate by 90°. */
export const ROAD_TEXTURE_VARIANTS = 3
export const ROAD_TEXTURE_SIZE = 256
export const ROAD_TEXTURE_SURFACES = ['street', 'dirt', 'ice'] as const
const CHANNELS = 4
const MIN_SWATCH_SIZE = 8
const FADE_DIVISOR = 8
const MIN_FADE_ROWS = 2
const HALF = .5
const HERMITE = { quadratic: 3, cubic: 2 }
const SOFT_VARIANT = { shifted: .65, mirrored: .35 }
const NOMINAL_REPEAT = 96

export function validateRoadAtlasDimensions(width: number, height: number): void {
  if (width !== ROAD_TEXTURE_SIZE * ROAD_TEXTURE_SURFACES.length || height !== ROAD_TEXTURE_SIZE) {
    throw new Error('Unexpected road artwork atlas dimensions')
  }
}

/** Write directly into the upload's ImageData when available. Adjacent
 * variants crossfade at corresponding pixels, so sample all three together
 * and keep the softer third variant unrounded until the final byte write. */
export function buildRoadTextureStrip(source: Uint8ClampedArray, size: number, destination?: Uint8ClampedArray): Uint8ClampedArray {
  if (!Number.isInteger(size) || size < MIN_SWATCH_SIZE || source.length !== size * size * CHANNELS) {
    throw new Error('Invalid road material swatch')
  }
  const length = source.length * ROAD_TEXTURE_VARIANTS
  const strip = destination ?? new Uint8ClampedArray(length)
  if (strip.length !== length || strip.buffer === source.buffer) throw new Error('Invalid road strip destination')
  const softOffset = length - source.length
  const fade = Math.max(MIN_FADE_ROWS, Math.floor(size / FADE_DIVISOR))
  const half = Math.floor(size * HALF)
  const third = Math.floor(size / ROAD_TEXTURE_VARIANTS)
  const row = size * CHANNELS
  const channel = (index: number): number => {
    const value = source[index]
    if (value === undefined) throw new Error('Road material sample outside swatch')
    return value
  }
  for (let y = 0; y < size; y++) {
    const fromEnd = size - 1 - y
    const t = Math.min(1, Math.min(y, fromEnd) / fade)
    const mix = HALF * (1 - t * t * (HERMITE.quadratic - HERMITE.cubic * t))
    // Each row fades towards at most one neighbor in the repeating strip.
    const previous = y < fromEnd ? mix : 0
    const next = mix - previous
    const mirrored = ((y + third) % size) * row
    const shifted = ((y + half) % size) * row
    const offset = ((y + third + third) % size) * row
    for (let x = 0; x < size; x++) {
      const reverse = (size - 1 - x) * CHANNELS
      const across = ((x + half) % size) * CHANNELS
      for (let c = 0; c < CHANNELS; c++) {
        const index = y * row + x * CHANNELS + c
        const first = channel(index)
        const second = channel(mirrored + reverse + c)
        const soft = channel(shifted + across + c) * SOFT_VARIANT.shifted + channel(offset + reverse + c) * SOFT_VARIANT.mirrored
        strip[index] = first * (1 - mix) + soft * previous + second * next
        strip[index + source.length] = second * (1 - mix) + first * previous + soft * next
        strip[index + softOffset] = soft * (1 - mix) + second * previous + first * next
      }
    }
  }
  return strip
}

/** Fit whole strips on closed circuits; preserve the nominal scale on open routes. */
export function roadTextureRepeat(length: number, closed: boolean): number {
  const nominal = NOMINAL_REPEAT * ROAD_TEXTURE_VARIANTS
  return closed && length > 0
    ? length / Math.max(1, Math.round(length / nominal)) / ROAD_TEXTURE_VARIANTS
    : NOMINAL_REPEAT
}
