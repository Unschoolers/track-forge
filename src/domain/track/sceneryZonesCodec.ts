import {
  compareZoneCells, isZoneCellIndex, isZoneDensity, isZoneKind, isZoneSeed, MAX_ZONE_CELLS,
  zoneCellKey, zoneKindsForEnvironment, type SceneryZones, type ZoneCell,
} from './sceneryZones.js'
import type { TrackEnvironmentId } from './trackEnvironmentId.js'

function hasZoneFields(value: object): value is Record<keyof ZoneCell, unknown> {
  return 'x' in value && 'y' in value && 'kind' in value && 'density' in value && 'seed' in value
}

function readZoneCell(value: unknown): ZoneCell | undefined {
  if (!value || typeof value !== 'object' || !hasZoneFields(value)) return
  const { x, y, kind, density, seed } = value
  if (!isZoneCellIndex(x) || !isZoneCellIndex(y) || !isZoneKind(kind)) return
  if (!isZoneDensity(density) || !isZoneSeed(seed)) return
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, kind, density, seed }
}

/** Drop malformed cells and over-budget layers without discarding the playable course. */
export function decodeSceneryZones(value: unknown, environmentId: TrackEnvironmentId = 'grass'): SceneryZones | undefined {
  if (!Array.isArray(value) || value.length > MAX_ZONE_CELLS) return
  const kinds = zoneKindsForEnvironment(environmentId)
  const cells = new Map<string, ZoneCell>()
  for (const entry of value) {
    const cell = readZoneCell(entry)
    if (!cell || !kinds.includes(cell.kind)) continue
    cells.set(zoneCellKey(cell.x, cell.y), cell)
  }
  return cells.size ? [...cells.values()].sort(compareZoneCells) : undefined
}
