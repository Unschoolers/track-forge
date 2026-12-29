import type { TrackEnvironmentId } from './trackEnvironmentId.js'

/** An optional cosmetic layer stored in world-aligned, 32-unit cells. */
export const ZONE_KINDS = ['forest', 'dark-forest', 'rocky', 'wetlands', 'pasture', 'orchard', 'small-town', 'spectators'] as const
export const CITY_ZONE_KINDS = ['city-old-town', 'city-downtown', 'city-industrial', 'city-park', 'spectators'] as const
export const KIDS_ZONE_KINDS = ['kids-laundry', 'kids-cozy', 'kids-bricks', 'kids-crafts', 'kids-toys', 'kids-bedtime', 'spectators'] as const
export const DESERT_ZONE_KINDS = ['desert-canyon', 'desert-oasis', 'desert-route', 'desert-ghost', 'desert-strip', 'desert-area', 'spectators'] as const
export type ZoneKind = (typeof ZONE_KINDS | typeof CITY_ZONE_KINDS | typeof DESERT_ZONE_KINDS | typeof KIDS_ZONE_KINDS)[number]
const NO_ZONE_KINDS: readonly ZoneKind[] = []
export const ZONE_CELL_SIZE = 32
/** Preserve legacy file bytes up to the original authoring limit. */
export const LEGACY_ZONE_CELLS = 8192
/** Untrusted runs must never expand to an unbounded in-memory cell array. */
export const MAX_ZONE_CELLS = 131_072
export const MIN_ZONE_DENSITY = 1
export const MAX_ZONE_DENSITY = 100
export const MAX_ZONE_SEED = 255
export const ZONE_WORLD_LIMIT = 10_000_000
const CELL_CENTER_RATIO = 0.5
export const ZONE_CELL_HALF_SIZE = ZONE_CELL_SIZE * CELL_CENTER_RATIO

export interface ZoneCell {
  readonly x: number
  readonly y: number
  readonly kind: ZoneKind
  readonly density: number
  readonly seed: number
}

export type SceneryZones = readonly ZoneCell[]

export function zoneKindsForEnvironment(environmentId: TrackEnvironmentId | undefined): readonly ZoneKind[] {
  if (environmentId === 'grass') return ZONE_KINDS
  if (environmentId === 'cityscape') return CITY_ZONE_KINDS
  if (environmentId === 'desert') return DESERT_ZONE_KINDS
  if (environmentId === 'kids-room') return KIDS_ZONE_KINDS
  return NO_ZONE_KINDS
}

export function supportsSceneryZones(environmentId: TrackEnvironmentId | undefined): boolean {
  return zoneKindsForEnvironment(environmentId).length > 0
}

export function isZoneKind(kind: unknown): kind is ZoneKind {
  return ZONE_KINDS.some(allowed => allowed === kind) || CITY_ZONE_KINDS.some(allowed => allowed === kind) ||
    DESERT_ZONE_KINDS.some(allowed => allowed === kind) ||
    KIDS_ZONE_KINDS.some(allowed => allowed === kind)
}

export function isZoneCellIndex(index: unknown): index is number {
  const limit = ZONE_WORLD_LIMIT / ZONE_CELL_SIZE
  return typeof index === 'number' && Number.isInteger(index) && index >= -limit && index < limit
}

export function isZoneDensity(density: unknown): density is number {
  return typeof density === 'number' && Number.isInteger(density) && density >= MIN_ZONE_DENSITY && density <= MAX_ZONE_DENSITY
}

export function isZoneSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_ZONE_SEED
}

export function zoneCellKey(x: number, y: number): string {
  return `${x}:${y}`
}

export function compareZoneCells(a: ZoneCell, b: ZoneCell): number {
  return a.y - b.y || a.x - b.x
}

export function sameZoneCell(first: ZoneCell, second: ZoneCell): boolean {
  return first.x === second.x && first.y === second.y && sameZoneStyle(first, second)
}

export function sameZoneStyle(first: Pick<ZoneCell, 'kind' | 'density' | 'seed'>, second: Pick<ZoneCell, 'kind' | 'density' | 'seed'>): boolean {
  return first.kind === second.kind && first.density === second.density && first.seed === second.seed
}
