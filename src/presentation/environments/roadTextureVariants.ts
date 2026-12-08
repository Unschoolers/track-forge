/** Three deterministic, smoothly joined variations of a seamless road swatch.
 * Keep the longitudinal grain direction: mirror/offset, never rotate by 90°. */
export const ROAD_TEXTURE_VARIANTS = 3
export const ROAD_TEXTURE_SIZE = 256
export const ROAD_TEXTURE_SURFACES = ['street', 'dirt', 'ice'] as const

export function validateRoadAtlasDimensions(width: number, height: number): void {
  if (width !== ROAD_TEXTURE_SIZE * ROAD_TEXTURE_SURFACES.length || height !== ROAD_TEXTURE_SIZE) {
    throw new Error('Unexpected road artwork atlas dimensions')
  }
}

export function buildRoadTextureStrip(source: Uint8ClampedArray, size: number): Uint8ClampedArray {
  if (!Number.isInteger(size) || size < 8 || source.length !== size * size * 4) {
    throw new Error('Invalid road material swatch')
  }
  const strip = new Uint8ClampedArray(source.length * ROAD_TEXTURE_VARIANTS)
  const fade = Math.max(2, Math.floor(size / 8))
  const half = Math.floor(size / 2)
  const third = Math.floor(size / 3)

  const channel = (x: number, y: number, c: number): number => {
    const value = source[((y % size) * size + x % size) * 4 + c]
    if (value === undefined) throw new Error('Road material sample outside swatch')
    return value
  }
  const sample = (variant: number, x: number, y: number, c: number): number => {
    if (variant === 0) return channel(x, y, c)
    if (variant === 1) return channel(size - 1 - x, y + third, c)
    // A quieter variation: blend two shifted versions to break up distinctive
    // sand patches, repairs and tire marks without changing the road palette.
    return channel(x + half, y + half, c) * 0.65 +
      channel(size - 1 - x, y + third * 2, c) * 0.35
  }

  for (let variant = 0; variant < ROAD_TEXTURE_VARIANTS; variant++) {
    blendRoadVariant(strip, size, fade, variant, sample)
  }
  return strip
}

type RoadSample = (variant: number, x: number, y: number, channel: number) => number

function blendRoadVariant(strip: Uint8ClampedArray, size: number, fade: number, variant: number, sample: RoadSample): void {
  for (let y = 0; y < size; y++) {
    const fromEnd = size - 1 - y
    const neighbor = y < fromEnd
      ? (variant + ROAD_TEXTURE_VARIANTS - 1) % ROAD_TEXTURE_VARIANTS
      : (variant + 1) % ROAD_TEXTURE_VARIANTS
    const t = Math.min(1, Math.min(y, fromEnd) / fade)
    const mix = 0.5 * (1 - t * t * (3 - 2 * t))
    for (let x = 0; x < size; x++) {
      for (let c = 0; c < 4; c++) {
        const value = sample(variant, x, y, c)
        strip[((variant * size + y) * size + x) * 4 + c] =
          mix === 0 ? value : value * (1 - mix) + sample(neighbor, x, y, c) * mix
      }
    }
  }
}

/** Fit whole strips on closed circuits; preserve the nominal scale on open routes. */
export function roadTextureRepeat(length: number, closed: boolean): number {
  const nominal = 96 * ROAD_TEXTURE_VARIANTS
  return closed && length > 0
    ? length / Math.max(1, Math.round(length / nominal)) / ROAD_TEXTURE_VARIANTS
    : 96
}
