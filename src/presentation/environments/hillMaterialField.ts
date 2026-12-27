import { WORLD_ELEVATION } from '@/domain/config'
import type { ElevationStrata } from './elevationMaterials'

/** Static, world-aligned material field. Four-world-unit samples and a
 * two-pass separable blur smooth the authored mesh without touching physics.
 * Padding covers both blur passes, so neighboring tiles agree at their edges. */
export const HILL_FIELD_STEP = 4
const BLUR_RADIUS = 2
const SLOPE_LIGHT_BUCKETS = 8
const SLOPE_HEIGHT_BUCKETS = 12
export const HILL_FIELD_RGBA = { channels: 4, blue: 2, alpha: 3, max: 255 } as const
// Two extra samples cover the interpolation neighbors on both sides of a
// tile seam after both blur passes in each axis.
export const HILL_FIELD_PADDING = HILL_FIELD_STEP * (BLUR_RADIUS * 2 + 2)

export function smoothHillField(input: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || input.length !== width * height * 4) {
    throw new RangeError('Invalid hill material field dimensions')
  }
  let source = input.slice()
  premultiplyHillField(source)
  let target = new Uint8ClampedArray(source.length)
  for (let pass = 0; pass < 4; pass++) {
    blurHillFieldPass(source, target, width, height, pass % 2 === 0)
    const previous = source
    source = target
    target = previous
  }
  return source
}

function premultiplyHillField(source: Uint8ClampedArray): void {
  // Store premultiplied values so transparent pixels do not contribute shade.
  for (let i = 0; i < source.length; i += 4) {
    const alpha = (source[i + 3] ?? 0) / 255
    for (let channel = 0; channel < 3; channel++) {
      source[i + channel] = (source[i + channel] ?? 0) * alpha
    }
  }
}

function blurHillFieldPass(source: Uint8ClampedArray, target: Uint8ClampedArray, width: number, height: number, horizontal: boolean): void {
  const lines = horizontal ? height : width
  const length = horizontal ? width : height
  const stride = horizontal ? 4 : width * 4
  for (let line = 0; line < lines; line++) {
    const base = line * (horizontal ? width * 4 : 4)
    for (let channel = 0; channel < 4; channel++) {
      blurHillFieldChannel(source, target, { base, length, stride, channel })
    }
  }
}

function blurHillFieldChannel(source: Uint8ClampedArray, target: Uint8ClampedArray, { base, length, stride, channel }: { base: number; length: number; stride: number; channel: number }): void {
  const at = (position: number): number =>
    source[base + Math.max(0, Math.min(length - 1, position)) * stride + channel] ?? 0
  let sum = 0
  for (let offset = -BLUR_RADIUS; offset <= BLUR_RADIUS; offset++) sum += at(offset)
  for (let position = 0; position < length; position++) {
    target[base + position * stride + channel] = sum / (BLUR_RADIUS * 2 + 1)
    sum += at(position + BLUR_RADIUS + 1) - at(position - BLUR_RADIUS)
  }
}

/** Convert blurred coverage into a feathered foot and a continuous material
 * mix. Keep the plateau opaque away from the boundary. */
export function hillSlopeChannels(level: number, height: number, shade: number): readonly [number, number, number] {
  const lightFraction = (shade + 1) / 2
  const heightFraction = height / WORLD_ELEVATION.levelHeight - (level - 1)
  // Red records slope coverage. Green encodes signed sunlight with a neutral
  // midpoint. Blue records local height, independent of light direction.
  return [HILL_FIELD_RGBA.max, hillChannelByte(lightFraction, SLOPE_LIGHT_BUCKETS), hillChannelByte(heightFraction, SLOPE_HEIGHT_BUCKETS)]
}

function hillChannelByte(fraction: number, buckets: number): number {
  const sample = Math.round(Math.max(0, Math.min(1, fraction)) * buckets)
  return Math.round(sample * HILL_FIELD_RGBA.max / buckets)
}

export interface HillMaterialWeights {
  readonly coverage: number; readonly slope: number; readonly light: number; readonly shadow: number; readonly height: number
}

export function hillMaterialWeights(field: Uint8ClampedArray, offset: number): HillMaterialWeights {
  const alpha = field[offset + HILL_FIELD_RGBA.alpha] ?? 0
  if (alpha === 0) return { coverage: 0, slope: 0, light: 0, shadow: 0, height: 0 }
  const edge = Math.max(0, Math.min(1, (alpha / HILL_FIELD_RGBA.max - 0.42) / 0.48))
  const red = field[offset] ?? 0
  const incidence = (2 * (field[offset + 1] ?? 0) - red) / alpha
  return {
    coverage: edge * edge * (3 - 2 * edge),
    slope: Math.min(1, red / alpha),
    light: Math.max(0, Math.min(1, incidence)),
    shadow: Math.max(0, Math.min(1, -incidence)),
    height: Math.min(1, (field[offset + HILL_FIELD_RGBA.blue] ?? 0) / Math.max(1, red)) * WORLD_ELEVATION.levelHeight,
  }
}
/** Expose a strip of the face around steep steps even when the underlying
 * mesh sampled only the plateau. Flat interiors stay clear of the rock. */

/** The blue channel encodes height relative to the current terrace only on
 * slope pixels. The remaining weight belongs to its flat, full-height top. */
export function hillSurfaceHeight(level: number, weights: HillMaterialWeights): number {
  const step = WORLD_ELEVATION.levelHeight
  return level * step - weights.slope * (step - weights.height)
}

/** Darkest at the foot of a rise, stronger on faces looking away from the sun. */
export function hillFootShade(weights: HillMaterialWeights): number {
  const foot = 1 - weights.height / WORLD_ELEVATION.levelHeight
  return weights.slope * foot * foot * (0.13 + 0.15 * weights.shadow)
}

export function hillFaceOpacity(slope: number, coverage: number): number {
  const edge = 4 * coverage * (1 - coverage)
  return Math.min(1, Math.max(edge, slope * 1.35))
}

export function hillStrataOpacity(strata: ElevationStrata, height: number, slope: number): number {
  let nearest = Infinity
  for (const center of strata.bands) nearest = Math.min(nearest, Math.abs(center - height))
  const band = Math.max(0, 1 - nearest / strata.halfWidth)
  return band * band * (3 - 2 * band) * slope * strata.strength
}

/** A narrow visual lip remains readable when a direct rise is too short to
 * contain a separate upper-slope facet in the canonical presentation mesh. */
export function hillLipOpacity(coverage: number): number {
  const lip = Math.max(0, 1 - Math.abs(coverage - 0.6) / 0.35)
  return lip * lip * 0.48
}
