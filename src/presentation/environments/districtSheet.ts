import { clamp } from '@/domain/geometry/math'
import url from '@/assets/baked/environments/scenery/districts.webp?url&no-inline'

/** Zone cells never allocate standalone Phaser prop frames or shadow atlases. */
export const DISTRICT_ATLAS = { id: 'districts', url, columns: 4, rows: 4 } as const
export const DISTRICT_LOTS = {
  'old-town-block': { first: 0, count: 8, width: 94, depth: 77, entrance: 32 },
  'downtown-block': { first: 8, count: 4, width: 90, depth: 104, entrance: 33 },
  'freight-block': { first: 12, count: 4, width: 94, depth: 83, entrance: 33 },
} as const
export type DistrictFeature = keyof typeof DISTRICT_LOTS

const NIGHT = {
  red: .29, green: .37, blue: .54, ambient: 9, sky: 19,
  windowRed: 176, windowGreen: 101, amber: 41, feather: 32,
  lampRed: 296, lampGreen: 196, lampBlue: 93,
}
const STRIDE = 4
const BLUE = 2
const ALPHA = 3

/** Retain amber panes and their anti-aliased edges. Reject red brick,
 * neutral metal and pale stone. Run once on first use of the night sheet. */
export function lightDistrictWindows(pixels: Uint8ClampedArray): void {
  for (let offset = 0; offset < pixels.length; offset += STRIDE) {
    if (!pixels[offset + ALPHA]) continue
    const r = pixels[offset] ?? 0
    const g = pixels[offset + 1] ?? 0
    const b = pixels[offset + BLUE] ?? 0
    const warm = Math.min(r - NIGHT.windowRed, g - NIGHT.windowGreen, g - b - NIGHT.amber)
    const lit = clamp(warm / NIGHT.feather, 0, 1)
    const shade = 1 - lit
    pixels[offset] = (r * NIGHT.red + NIGHT.ambient) * shade + lit * NIGHT.lampRed
    pixels[offset + 1] = (g * NIGHT.green + NIGHT.ambient) * shade + lit * NIGHT.lampGreen
    pixels[offset + BLUE] = (b * NIGHT.blue + NIGHT.sky) * shade + lit * NIGHT.lampBlue
  }
}
