import { clamp } from '@/domain/geometry/math'
import oldTown from '@/assets/baked/environments/scenery/old-town.webp?url&no-inline'
import downtown from '@/assets/baked/environments/scenery/downtown.webp?url&no-inline'
import docks from '@/assets/baked/environments/scenery/docks.webp?url&no-inline'
import park from '@/assets/baked/environments/scenery/park.webp?url&no-inline'
import festival from '@/assets/baked/environments/scenery/festival.webp?url&no-inline'
import { DISTRICT_CELL, DISTRICT_COUNTS, type DistrictFeature } from './districtCatalog'

export type { DistrictFeature } from './districtCatalog'

const COLUMNS = 4
function sheet(feature: DistrictFeature, id: string, url: string) {
  return { id, url, columns: COLUMNS, rows: DISTRICT_COUNTS[feature] / COLUMNS, cell: DISTRICT_CELL }
}

export const DISTRICT_ATLASES = {
  'old-town-block': sheet('old-town-block', 'old-town', oldTown),
  'downtown-block': sheet('downtown-block', 'downtown', downtown),
  'freight-block': sheet('freight-block', 'docks', docks),
}

const DETAIL_CELL = 128
export const CITY_DETAIL_ATLASES = {
  'city-bench': { id: 'park', url: park, columns: COLUMNS, rows: 1, cell: DETAIL_CELL },
  'city-festival': { id: 'festival', url: festival, columns: COLUMNS, rows: 1, cell: DETAIL_CELL },
} as const

export const CITY_SHEETS = { ...DISTRICT_ATLASES, ...CITY_DETAIL_ATLASES }
export type CitySheetFeature = keyof typeof CITY_SHEETS

const HOME = { single: 8, pitched: 9, turret: 11, loft: 12 }
const OFFICE = { stepped: 27, atrium: 31, helipad: 29, garden: 21 }
const WORKS = { containers: 6, depot: 11, loader: 5, tanks: 12 }
export const DISTRICT_LOTS = {
  'old-town-block': { size: 74, entrance: 28, heights: [HOME.pitched, HOME.loft, HOME.turret, HOME.single, HOME.pitched, HOME.single, HOME.loft, HOME.single, HOME.pitched, HOME.loft, HOME.single, HOME.turret] },
  'downtown-block': { size: 76, entrance: 30, heights: [OFFICE.stepped, OFFICE.atrium, OFFICE.helipad, OFFICE.garden, OFFICE.atrium, OFFICE.stepped, OFFICE.garden, OFFICE.helipad] },
  'freight-block': { size: 86, entrance: 33, heights: [WORKS.containers, WORKS.depot, WORKS.loader, WORKS.tanks, WORKS.loader, WORKS.depot, WORKS.tanks, WORKS.containers, WORKS.loader, WORKS.containers, WORKS.tanks, WORKS.containers] },
} as const
const DRIVE = { house: 3, corner: 7, villa: 8, side: 60, x: -11, y: -5 }
const HALF = .5

export function districtRoof(feature: DistrictFeature, variant: number) {
  const { heights, size, entrance } = DISTRICT_LOTS[feature]
  const height = heights[variant]
  if (height === undefined) throw new Error('Unknown district building variant')
  const drive = feature === 'old-town-block' && (variant === DRIVE.house || variant === DRIVE.corner || variant === DRIVE.villa)
  const side = drive ? DRIVE.side : size
  return { cell: variant, side, x: drive ? DRIVE.x : 0, y: drive ? DRIVE.y : entrance - side * HALF, height, drive }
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
interface Pane { cell: string; x: number; y: number; width: number; height: number }
const SKYLIGHTS: readonly Pane[] = [
  { cell: 'tile', x: 107, y: 57, width: 38, height: 26 },
  { cell: 'mansard', x: 71, y: 99, width: 18, height: 25 }, { cell: 'mansard', x: 169, y: 100, width: 17, height: 24 }, { cell: 'mansard', x: 72, y: 185, width: 17, height: 26 }, { cell: 'mansard', x: 169, y: 185, width: 17, height: 26 },
  { cell: 'drive', x: 42, y: 139, width: 18, height: 29 }, { cell: 'drive', x: 195, y: 141, width: 26, height: 39 },
  { cell: 'terrace', x: 52, y: 78, width: 58, height: 94 },
  { cell: 'gable', x: 120, y: 44, width: 18, height: 16 }, { cell: 'gable', x: 43, y: 116, width: 20, height: 18 }, { cell: 'gable', x: 195, y: 116, width: 19, height: 18 }, { cell: 'gable', x: 120, y: 189, width: 18, height: 19 },
  { cell: 'corner', x: 91, y: 70, width: 18, height: 14 }, { cell: 'corner', x: 156, y: 70, width: 18, height: 14 },
  { cell: 'stepped', x: 98, y: 91, width: 64, height: 64 }, { cell: 'atrium', x: 70, y: 94, width: 116, height: 68 },
  { cell: 'shed', x: 41, y: 78, width: 120, height: 13 }, { cell: 'shed', x: 41, y: 118, width: 120, height: 13 },
  { cell: 'shed', x: 41, y: 159, width: 120, height: 13 },
  { cell: 'bridge', x: 99, y: 95, width: 57, height: 41 },
  { cell: 'pool', x: 144, y: 52, width: 80, height: 155 },
]

const COOL_GLASS = new Set(['stepped', 'atrium', 'bridge', 'pool'])
const GLASS = { house: 1, tower: 2, red: 136, green: 215, blue: 255, intensity: .68, exposure: 145 }

function maskPane(mask: Uint8Array, width: number, origin: number, pane: Pane): void {
  const { cell, width: w, height: h } = pane
  const type = COOL_GLASS.has(cell) ? GLASS.tower : GLASS.house
  for (let line = 0; line < h; line++) {
    const v = (line + HALF) / (h * HALF) - 1
    const inset = cell === 'atrium' ? Math.round(w * HALF * (1 - Math.sqrt(1 - v * v))) : 0
    const start = origin + line * width
    mask.fill(type, start + inset, start + w - inset)
  }
}

const MANUAL_ROW = 1
const MANUAL_CELLS: readonly string[] = ['tile', 'mansard', 'turret', 'drive', 'stepped', 'atrium']
const GLASS_CELLS: Record<CitySheetFeature, readonly string[]> = {
  'old-town-block': ['tile', 'mansard', 'turret', 'drive', 'garden', 'terrace', 'gable', 'corner'],
  'downtown-block': ['stepped', 'atrium', '', '', '', 'bridge', 'pool'],
  'freight-block': ['', 'shed'],
  'city-bench': [],
  'city-festival': [],
}

// Manual props keep the 256px source coordinates. Each district cell has
// the same registration at 192px. Cache only the small panes that exist.
const paneMasks = new Map<string, Uint8Array>()
function cellGlass(width: number, cell: string): Uint8Array | undefined {
  const cached = paneMasks.get(cell)
  if (cached) return cached
  const panes = SKYLIGHTS.filter(pane => pane.cell === cell)
  if (!panes.length) return
  const mask = new Uint8Array(width * width)
  const scale = width / CELL
  for (const pane of panes) {
    const origin = Math.round(pane.y * scale) * width + Math.round(pane.x * scale)
    maskPane(mask, width, origin, { ...pane, width: Math.round(pane.width * scale), height: Math.round(pane.height * scale) })
  }
  paneMasks.set(cell, mask)
  return mask
}

function propGlass(width: number, pixels: number): Uint8Array {
  const mask = new Uint8Array(pixels)
  for (const pane of SKYLIGHTS) {
    const column = MANUAL_CELLS.indexOf(pane.cell)
    if (column < 0) continue
    const origin = (MANUAL_ROW * CELL + pane.y) * width + column * CELL + pane.x
    maskPane(mask, width, origin, pane)
  }
  return mask
}

function glassMask(width: number, length: number, variant: number, feature?: CitySheetFeature, illuminated = true): Uint8Array | undefined {
  if (!illuminated) return
  if (!feature) return propGlass(width, length / STRIDE)
  const cell = GLASS_CELLS[feature][variant]
  return cell ? cellGlass(width, cell) : undefined
}

export function lightDistrictWindows({ data: pixels, width }: Pick<ImageData, 'data' | 'width'>, feature?: CitySheetFeature, variant = 0, illuminated?: boolean): void {
  const mask = glassMask(width, pixels.length, variant, feature, illuminated)
  const start = feature ? 0 : CELL * width * STRIDE
  for (let offset = start; offset < pixels.length; offset += STRIDE) {
    if (!pixels[offset + ALPHA]) continue
    const r = pixels[offset] ?? 0
    const g = pixels[offset + 1] ?? 0
    const b = pixels[offset + BLUE] ?? 0
    const material = mask?.[offset / STRIDE]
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
