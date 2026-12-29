import { clamp } from '@/domain/geometry/math'
import url from '@/assets/baked/environments/scenery/districts.webp?url&no-inline'

/** Zone cells never allocate standalone Phaser prop frames or shadow atlases. */
export const DISTRICT_ATLAS = { id: 'districts', url, columns: 4, rows: 4 } as const
const HOME = { single: 8, pitched: 9, turret: 11, loft: 12 }
const OFFICE = { stepped: 20, atrium: 23, helipad: 22, garden: 17 }
const WORKS = { containers: 6, depot: 11, loader: 5, tanks: 12 }
export const DISTRICT_LOTS = {
  'old-town-block': { first: 0, count: 8, size: 74, entrance: 28, heights: [HOME.pitched, HOME.loft, HOME.turret, HOME.single, HOME.pitched, HOME.single, HOME.loft, HOME.single] },
  'downtown-block': { first: 8, count: 4, size: 76, entrance: 30, heights: [OFFICE.stepped, OFFICE.atrium, OFFICE.helipad, OFFICE.garden] },
  'freight-block': { first: 12, count: 4, size: 86, entrance: 33, heights: [WORKS.containers, WORKS.depot, WORKS.loader, WORKS.tanks] },
} as const
export type DistrictFeature = keyof typeof DISTRICT_LOTS

const DRIVE = { house: 3, corner: 7, side: 60, x: -11, y: -5 }
const HALF = .5

export function districtRoof(feature: DistrictFeature, variant: number) {
  const { first, heights, size, entrance } = DISTRICT_LOTS[feature]
  const height = heights[variant]
  if (height === undefined) throw new Error('Unknown district building variant')
  const drive = feature === 'old-town-block' && (variant === DRIVE.house || variant === DRIVE.corner)
  const side = drive ? DRIVE.side : size
  return { cell: first + variant, side, x: drive ? DRIVE.x : 0, y: drive ? DRIVE.y : entrance - side * HALF, height, drive }
}

const NIGHT = {
  red: .34, green: .41, blue: .56, ambient: 9, sky: 19,
  threshold: 6, feather: 42,
  warm: { red: 294, green: 195, blue: 93 },
}
const STRIDE = 4
const BLUE = 2
const ALPHA = 3
const CELL = 256

// Bounds in each overhead cell. A glass color test inside the rectangles
// keeps dormer frames, copper cladding and photovoltaic panels unlit.
interface Pane { cell: number; x: number; y: number; width: number; height: number }
const SKYLIGHTS: readonly Pane[] = [
  { cell: 0, x: 107, y: 57, width: 38, height: 26 },
  { cell: 1, x: 71, y: 99, width: 18, height: 25 }, { cell: 1, x: 169, y: 100, width: 17, height: 24 }, { cell: 1, x: 72, y: 185, width: 17, height: 26 }, { cell: 1, x: 169, y: 185, width: 17, height: 26 },
  { cell: 3, x: 42, y: 139, width: 18, height: 29 }, { cell: 3, x: 195, y: 141, width: 26, height: 39 },
  { cell: 5, x: 52, y: 78, width: 58, height: 94 },
  { cell: 6, x: 120, y: 44, width: 18, height: 16 }, { cell: 6, x: 43, y: 116, width: 20, height: 18 }, { cell: 6, x: 195, y: 116, width: 19, height: 18 }, { cell: 6, x: 120, y: 189, width: 18, height: 19 },
  { cell: 7, x: 91, y: 70, width: 18, height: 14 }, { cell: 7, x: 156, y: 70, width: 18, height: 14 },
  { cell: 8, x: 98, y: 91, width: 64, height: 64 }, { cell: 9, x: 70, y: 94, width: 116, height: 68 },
  { cell: 13, x: 41, y: 78, width: 120, height: 13 }, { cell: 13, x: 41, y: 118, width: 120, height: 13 },
  { cell: 13, x: 41, y: 159, width: 120, height: 13 },
]

const OVAL = 9
const MANUAL_ROW_STEP = 2
const GLASS = { house: 1, tower: 2, officeStart: 8, officeEnd: 12, red: 136, green: 215, blue: 255, intensity: .68, exposure: 145 }

function maskPane(mask: Uint8Array, width: number, origin: number, pane: Pane): void {
  const { cell, width: w, height: h } = pane
  const type = cell >= GLASS.officeStart && cell < GLASS.officeEnd ? GLASS.tower : GLASS.house
  for (let line = 0; line < h; line++) {
    const v = (line + HALF) / (h * HALF) - 1
    const inset = cell === OVAL ? Math.round(w * HALF * (1 - Math.sqrt(1 - v * v))) : 0
    const start = origin + line * width
    mask.fill(type, start + inset, start + w - inset)
  }
}

function markSkylights(width: number, pixels: number, manual: boolean): Uint8Array {
  const mask = new Uint8Array(pixels)
  const columns = DISTRICT_ATLAS.columns
  for (const pane of SKYLIGHTS) {
    const { cell, x, y } = pane
    const row = Math.floor(cell / columns)
    // The manual city sheet has a single row of four houses then four towers.
    if (manual && row % MANUAL_ROW_STEP) continue
    const left = CELL * (cell % columns + (manual && row ? columns : 0)) + x
    const top = CELL * (manual ? 1 : row) + y
    maskPane(mask, width, top * width + left, pane)
  }
  return mask
}

/** Transform the cached night sheet once, preserving transparent gutters. */
export function lightDistrictWindows({ data: pixels, width }: Pick<ImageData, 'data' | 'width'>, manual = false): void {
  const panes = markSkylights(width, pixels.length / STRIDE, manual)
  const start = manual ? CELL * width * STRIDE : 0
  for (let offset = start; offset < pixels.length; offset += STRIDE) {
    if (!pixels[offset + ALPHA]) continue
    const r = pixels[offset] ?? 0
    const g = pixels[offset + 1] ?? 0
    const b = pixels[offset + BLUE] ?? 0
    const material = panes[offset / STRIDE]
    const tower = material === GLASS.tower
    const emission = tower ? Math.min(GLASS.intensity, g / GLASS.exposure) : 1
    const lit = material ? emission * clamp((b - r - NIGHT.threshold) / NIGHT.feather, 0, 1) : 0
    const light = tower ? GLASS : NIGHT.warm
    const shade = 1 - lit
    pixels[offset] = (r * NIGHT.red + NIGHT.ambient) * shade + lit * light.red
    pixels[offset + 1] = (g * NIGHT.green + NIGHT.ambient) * shade + lit * light.green
    pixels[offset + BLUE] = (b * NIGHT.blue + NIGHT.sky) * shade + lit * light.blue
  }
}
