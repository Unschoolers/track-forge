import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { colorFromHex } from './bitmapTerrainPalette'
import { roadColorsForEnvironment } from './roadMaterials'
import { roadSurfaceBlendWeight, type RoadSurfaceBlend } from './roadSurfaceBlend'

export type RoadBlendColorKey = 'edge' | 'road' | 'nightEdge' | 'nightRoad'

const RGB = { redShift: 16, greenShift: 8, radix: 16, digits: 6 }
const MIDPOINT = .5

export function mixChannel(before: number, after: number, weight: number): number {
  return Math.round(before + (after - before) * weight)
}

/** Sample the original surface palettes at a fraction of a painted section. */
export function roadBlendColor(blend: RoadSurfaceBlend, length: number, environment: TrackEnvironmentId, key: RoadBlendColorKey, fraction = MIDPOINT): number {
  const weight = roadSurfaceBlendWeight(blend, length * fraction)
  const [red, green, blue] = colorFromHex(roadColorsForEnvironment(blend.before, environment)[key])
  const [nextRed, nextGreen, nextBlue] = colorFromHex(roadColorsForEnvironment(blend.after, environment)[key])
  return (mixChannel(red, nextRed, weight) << RGB.redShift) |
    (mixChannel(green, nextGreen, weight) << RGB.greenShift) |
    mixChannel(blue, nextBlue, weight)
}

export function roadBlendCss(blend: RoadSurfaceBlend, length: number, environment: TrackEnvironmentId, key: RoadBlendColorKey, fraction = MIDPOINT): string {
  return `#${roadBlendColor(blend, length, environment, key, fraction).toString(RGB.radix).padStart(RGB.digits, '0')}`
}
