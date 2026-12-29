import type { ZoneCell } from '@/domain/track/sceneryZones'
import { mixDiffuse, smoothDiffuse } from './groundDiffuseField'
import { createGroundTileRandom } from './groundTexture'

export type HabitatFeature = 'pine' | 'birch' | 'outcrop'

export interface HabitatRule {
  readonly feature: HabitatFeature | 'tree' | 'shrub' | 'flowers' | 'log' | 'boulder' | 'stones'
  readonly chance: number
  readonly minSize: number
  readonly maxSize: number
  readonly spacing?: number
  readonly edgeChance?: number
}

const EMPTY: readonly HabitatRule[] = []
const FOREST_FLOOR = [
  { feature: 'shrub', chance: .66, edgeChance: .78, minSize: 29, maxSize: 48 },
  { feature: 'flowers', chance: .23, edgeChance: .69, minSize: 19, maxSize: 38 },
  { feature: 'log', chance: .12, minSize: 35, maxSize: 55 },
] as const satisfies readonly HabitatRule[]

const DARK_FLOOR = [
  { feature: 'shrub', chance: .56, edgeChance: .76, minSize: 28, maxSize: 42 },
  { feature: 'flowers', chance: .06, edgeChance: .20, minSize: 17, maxSize: 31 },
  { feature: 'log', chance: .21, minSize: 35, maxSize: 54 },
] as const satisfies readonly HabitatRule[]

const OAK_GROVE = [{ feature: 'tree', chance: .71, edgeChance: .42, minSize: 68, maxSize: 99 }, ...FOREST_FLOOR] as const satisfies readonly HabitatRule[]
const BIRCH_GROVE = [{ feature: 'birch', chance: .83, edgeChance: .55, minSize: 59, maxSize: 86 }, ...FOREST_FLOOR] as const satisfies readonly HabitatRule[]
const PINE_GROVE = [{ feature: 'pine', chance: .76, edgeChance: .51, minSize: 71, maxSize: 96 }, ...FOREST_FLOOR] as const satisfies readonly HabitatRule[]
const TALL_PINE_GROVE = [{ feature: 'pine', chance: .94, edgeChance: .72, minSize: 83, maxSize: 107 }, ...DARK_FLOOR] as const satisfies readonly HabitatRule[]
const DARK_OAK_GROVE = [{ feature: 'tree', chance: .91, edgeChance: .63, minSize: 91, maxSize: 108, spacing: .18 }, ...DARK_FLOOR] as const satisfies readonly HabitatRule[]
const BIRCH_FRINGE = [{ feature: 'birch', chance: .72, edgeChance: .65, minSize: 66, maxSize: 86 }, ...DARK_FLOOR] as const satisfies readonly HabitatRule[]

const ROCK_FOOT = [
  { feature: 'boulder', chance: .56, minSize: 20, maxSize: 64 },
  { feature: 'stones', chance: .90, minSize: 15, maxSize: 35 },
] as const satisfies readonly HabitatRule[]
const ROCK_SHELF = [
  { feature: 'boulder', chance: .24, minSize: 20, maxSize: 64 },
  { feature: 'stones', chance: .94, minSize: 15, maxSize: 35 },
  { feature: 'outcrop', chance: .98, edgeChance: .76, minSize: 72, maxSize: 108 },
] as const satisfies readonly HabitatRule[]

export const HABITAT_RULES = {
  forest: [...OAK_GROVE, ...PINE_GROVE, ...BIRCH_GROVE],
  'dark-forest': [...TALL_PINE_GROVE, ...DARK_OAK_GROVE, ...BIRCH_FRINGE],
  rocky: [...ROCK_FOOT, ...ROCK_SHELF],
} as const

const GROVE = { scale: 6, scatter: .19, birchBelow: .36, edgeBirchBelow: .52, pineAbove: .64, darkOakBelow: .40 }
const BEDROCK = { length: 13, width: 5, skew: .42, contour: .51, tolerance: .155 }
const FIELD = { x: 73_856_093, y: 19_349_663, seed: 83_492_791, salt: 0x11f5e }

function lattice(x: number, y: number, seed: number): number {
  const sample = Math.imul(x, FIELD.x) ^ Math.imul(y, FIELD.y)
  return createGroundTileRandom(sample, Math.imul(seed, FIELD.seed) ^ FIELD.salt)()
}

/** Sample shared lattice corners so a whole brush stroke grows distinct groves. */
function habitatField(x: number, y: number, seed: number): number {
  const col = Math.floor(x), row = Math.floor(y)
  const across = smoothDiffuse(x - col), down = smoothDiffuse(y - row)
  return mixDiffuse(
    mixDiffuse(lattice(col, row, seed), lattice(col + 1, row, seed), across),
    mixDiffuse(lattice(col, row + 1, seed), lattice(col + 1, row + 1, seed), across),
    down,
  )
}

const HERD = { length: 6, width: 4, low: .14, high: 1.12, threshold: .32, range: .34 }

/** Vary the grazing density over several cells so herds leave open pasture between them. */
export function pastureDensity({ x, y, seed }: ZoneCell): number {
  const sample = habitatField(x / HERD.length, y / HERD.width, seed)
  const blend = Math.max(0, Math.min(1, (sample - HERD.threshold) / HERD.range))
  return mixDiffuse(HERD.low, HERD.high, smoothDiffuse(blend))
}

function rockyHabitat({ x, y, seed }: ZoneCell): readonly HabitatRule[] {
  // Follow a contour in a stretched and skewed field. Neighboring shelves
  // read as the same bed of rock with an apron of loose material beside it.
  const sample = habitatField(x / BEDROCK.length, (y - x * BEDROCK.skew) / BEDROCK.width, seed + FIELD.salt)
  return Math.abs(sample - BEDROCK.contour) < BEDROCK.tolerance ? ROCK_SHELF : ROCK_FOOT
}

export function meadowHabitat(cell: ZoneCell, edge: boolean): readonly HabitatRule[] {
  if (cell.kind === 'rocky') return rockyHabitat(cell)
  if (cell.kind !== 'forest' && cell.kind !== 'dark-forest') return EMPTY

  const grove = habitatField(cell.x / GROVE.scale, cell.y / GROVE.scale, cell.seed)
  const sample = mixDiffuse(grove, lattice(cell.x, cell.y, cell.seed), GROVE.scatter)
  if (cell.kind === 'dark-forest') {
    if (edge && sample < GROVE.birchBelow) return BIRCH_FRINGE
    return sample < GROVE.darkOakBelow ? DARK_OAK_GROVE : TALL_PINE_GROVE
  }
  if (sample < (edge ? GROVE.edgeBirchBelow : GROVE.birchBelow)) return BIRCH_GROVE
  return sample > GROVE.pineAbove ? PINE_GROVE : OAK_GROVE
}
