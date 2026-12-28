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
  windowRed: 131, windowGreen: 82, amber: 31, feather: 46,
  lampRed: 296, lampGreen: 196, lampBlue: 93,
}
const STRIDE = 4
const BLUE = 2
const ALPHA = 3

interface Fixture {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

// Pixel bounds on the 1024px sheet. Some gables and roof tiles have exactly
// the same amber as the glazing, so hue alone cannot separate them.
const FIXTURES: readonly Fixture[] = [
  // Old Town, north row
  { x: 42, y: 128, w: 166, h: 26 }, { x: 37, y: 199, w: 184, h: 31 },
  { x: 330, y: 95, w: 19, h: 23 }, { x: 428, y: 94, w: 18, h: 24 },
  { x: 295, y: 135, w: 88, h: 27 }, { x: 405, y: 136, w: 20, h: 25 },
  { x: 445, y: 136, w: 21, h: 25 },
  { x: 336, y: 185, w: 44, h: 31 }, { x: 406, y: 186, w: 18, h: 26 },
  { x: 575, y: 129, w: 106, h: 32 }, { x: 620, y: 96, w: 18, h: 16 },
  { x: 576, y: 186, w: 104, h: 25 }, { x: 711, y: 111, w: 14, h: 106 },
  { x: 832, y: 91, w: 140, h: 21 }, { x: 830, y: 135, w: 142, h: 32 }, { x: 828, y: 190, w: 147, h: 33 },
  // Old Town, south row
  { x: 129, y: 359, w: 17, h: 22 }, { x: 191, y: 359, w: 15, h: 22 },
  { x: 55, y: 439, w: 17, h: 26 }, { x: 316, y: 393, w: 68, h: 41 },
  { x: 317, y: 446, w: 136, h: 36 },
  { x: 687, y: 355, w: 15, h: 16 }, { x: 565, y: 403, w: 63, h: 21 },
  { x: 664, y: 404, w: 15, h: 22 }, { x: 706, y: 404, w: 15, h: 22 },
  { x: 563, y: 447, w: 18, h: 24 }, { x: 707, y: 448, w: 15, h: 22 },
  { x: 815, y: 401, w: 164, h: 29 }, { x: 815, y: 443, w: 163, h: 40 },
  // Office floors and entrances
  { x: 62, y: 652, w: 36, h: 72 }, { x: 119, y: 621, w: 19, h: 78 },
  { x: 162, y: 652, w: 34, h: 72 }, { x: 103, y: 725, w: 53, h: 23 },
  { x: 319, y: 592, w: 135, h: 119 }, { x: 335, y: 725, w: 100, h: 24 },
  { x: 573, y: 601, w: 134, h: 146 }, { x: 809, y: 616, w: 172, h: 128 },
  // Dock lamps and factory glazing
  { x: 72, y: 922, w: 128, h: 14 }, { x: 290, y: 926, w: 180, h: 26 },
  { x: 329, y: 962, w: 106, h: 19 }, { x: 889, y: 956, w: 112, h: 27 },
]
const OFFICE_LIGHTS: readonly Fixture[] = [
  { x: 340, y: 597, w: 13, h: 9 }, { x: 406, y: 615, w: 9, h: 9 },
  { x: 420, y: 615, w: 13, h: 9 }, { x: 356, y: 631, w: 21, h: 10 },
  { x: 382, y: 652, w: 10, h: 8 }, { x: 330, y: 667, w: 18, h: 10 },
  { x: 405, y: 668, w: 9, h: 9 }, { x: 356, y: 686, w: 10, h: 8 },
]

const PANE = { amber: 1, glass: 2, exposure: 195, max: .84 }
function markFixtures(mask: Uint8Array, width: number, fixtures: readonly Fixture[], material: number): void {
  for (const { x, y, w, h } of fixtures) {
    for (let row = y; row < y + h; row++) {
      const first = row * width + x
      mask.fill(material, first, first + w)
    }
  }
}

function emission(material: number, r: number, g: number, b: number): number {
  if (!material) return 0
  if (material === PANE.glass) return Math.min(PANE.max, g / PANE.exposure)
  const warm = Math.min(r - NIGHT.windowRed, g - NIGHT.windowGreen, g - b - NIGHT.amber)
  return clamp(warm / NIGHT.feather, 0, 1)
}

/** A transient, single-channel mask for the initial night bake only. */
export function lightDistrictWindows({ data: pixels, width }: Pick<ImageData, 'data' | 'width'>): void {
  const panes = new Uint8Array(pixels.length / STRIDE)
  markFixtures(panes, width, FIXTURES, PANE.amber)
  markFixtures(panes, width, OFFICE_LIGHTS, PANE.glass)
  for (let offset = 0; offset < pixels.length; offset += STRIDE) {
    if (!pixels[offset + ALPHA]) continue
    const r = pixels[offset] ?? 0
    const g = pixels[offset + 1] ?? 0
    const b = pixels[offset + BLUE] ?? 0
    const lit = emission(panes[offset / STRIDE] ?? 0, r, g, b)
    const shade = 1 - lit
    pixels[offset] = (r * NIGHT.red + NIGHT.ambient) * shade + lit * NIGHT.lampRed
    pixels[offset + 1] = (g * NIGHT.green + NIGHT.ambient) * shade + lit * NIGHT.lampGreen
    pixels[offset + BLUE] = (b * NIGHT.blue + NIGHT.sky) * shade + lit * NIGHT.lampBlue
  }
}
