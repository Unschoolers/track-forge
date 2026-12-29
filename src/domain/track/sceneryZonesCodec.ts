import type { Track } from '../model.js'
import type { EnvironmentAppearance, NestedAppearanceLayers } from './environmentAppearance.js'
import {
  compareZoneCells, isZoneCellIndex, isZoneDensity, isZoneKind, isZoneSeed, LEGACY_ZONE_CELLS, MAX_ZONE_CELLS,
  sameZoneStyle, zoneCellKey, zoneKindsForEnvironment, type SceneryZones, type ZoneCell, type ZoneKind,
} from './sceneryZones.js'
import type { TrackEnvironmentId } from './trackEnvironmentId.js'

const ROW_VERSION = 1
const ROW_FIELDS = 6
type ZoneRun = [y: number, x: number, length: number, kind: ZoneKind, density: number, seed: number]
type PackedZones = { readonly version: typeof ROW_VERSION; readonly rows: readonly ZoneRun[] }
type StoredAppearance = Omit<EnvironmentAppearance, 'sceneryZones'> & { readonly sceneryZones?: SceneryZones | PackedZones }

export type EncodedTrack<T extends Track = Track> = Omit<T, keyof NestedAppearanceLayers | 'sceneryZones'> &
  StoredAppearance & Readonly<Partial<Record<keyof NestedAppearanceLayers, StoredAppearance>>>

function hasZoneFields(value: object): value is Record<keyof ZoneCell, unknown> {
  return 'x' in value && 'y' in value && 'kind' in value && 'density' in value && 'seed' in value
}

function validZoneCell(value: unknown): value is ZoneCell {
  if (!value || typeof value !== 'object' || !hasZoneFields(value)) return false
  const { x, y, kind, density, seed } = value
  return isZoneCellIndex(x) && isZoneCellIndex(y) && isZoneKind(kind) && isZoneDensity(density) && isZoneSeed(seed)
}

function readZoneCell(value: unknown): ZoneCell | undefined {
  if (!validZoneCell(value)) return
  const { x, y, kind, density, seed } = value
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, kind, density, seed }
}

function canonicalCells(cells: SceneryZones): SceneryZones {
  const distinct = new Map<string, ZoneCell>()
  for (const cell of cells) distinct.set(zoneCellKey(cell.x, cell.y), cell)
  return [...distinct.values()].sort(compareZoneCells)
}

function ordered(cells: SceneryZones): boolean {
  return cells.every((cell, index) => {
    const previous = cells[index - 1]
    return !previous || compareZoneCells(previous, cell) < 0
  })
}

function packZones(cells: SceneryZones): PackedZones {
  const rows: ZoneRun[] = []
  let previous: ZoneCell | undefined
  let run: ZoneRun | undefined
  for (const cell of ordered(cells) ? cells : canonicalCells(cells)) {
    if (run && previous && previous.y === cell.y && previous.x + 1 === cell.x && sameZoneStyle(previous, cell)) {
      run[2]++
    } else {
      run = [cell.y, cell.x, 1, cell.kind, cell.density, cell.seed]
      rows.push(run)
    }
    previous = cell
  }
  return { version: ROW_VERSION, rows }
}

function packIfLarge(zones: SceneryZones | undefined): PackedZones | undefined {
  return zones && zones.length > LEGACY_ZONE_CELLS ? packZones(zones) : undefined
}

function packAppearanceIfLarge(appearance: EnvironmentAppearance | undefined): StoredAppearance | undefined {
  const sceneryZones = packIfLarge(appearance?.sceneryZones)
  return sceneryZones && { ...appearance, sceneryZones }
}

/** Storage and transfer only. Keep the in-memory editor and renderer on ordinary cells. */
export function encodeTrackZones<T extends Track>(track: T): EncodedTrack<T> {
  const meadow = packIfLarge(track.sceneryZones)
  const city = packAppearanceIfLarge(track.cityscapeAppearance)
  const desert = packAppearanceIfLarge(track.desertAppearance)
  const room = packAppearanceIfLarge(track.kidsRoomAppearance)
  if (!meadow && !city && !desert && !room) return track
  return {
    ...track,
    ...(meadow ? { sceneryZones: meadow } : {}),
    ...(city ? { cityscapeAppearance: city } : {}),
    ...(desert ? { desertAppearance: desert } : {}),
    ...(room ? { kidsRoomAppearance: room } : {}),
  }
}

function validLength(length: unknown): length is number {
  return typeof length === 'number' && Number.isSafeInteger(length) && length > 0
}

function validRun(value: unknown, kinds: readonly ZoneKind[]): value is ZoneRun {
  if (!Array.isArray(value) || value.length !== ROW_FIELDS) return false
  const [y, x, length, kind, density, seed]: readonly unknown[] = value
  if (!validLength(length)) return false
  return isZoneCellIndex(y) && isZoneCellIndex(x) && isZoneCellIndex(x + length - 1) &&
    isZoneKind(kind) && kinds.includes(kind) && isZoneDensity(density) && isZoneSeed(seed)
}

/** Check the complete decoded size and row ordering before allocating any cells. */
function validRuns(rows: readonly unknown[], kinds: readonly ZoneKind[]): rows is readonly ZoneRun[] {
  if (!rows.length || rows.length > MAX_ZONE_CELLS) return false
  let total = 0
  let priorY = -Infinity
  let endX = -Infinity
  for (const row of rows) {
    if (!validRun(row, kinds)) return false
    const [y, x, length] = row
    total += length
    if (total > MAX_ZONE_CELLS || y < priorY || (y === priorY && x < endX)) return false
    priorY = y
    endX = x + length
  }
  return true
}

function unpackZones(value: unknown, kinds: readonly ZoneKind[]): SceneryZones | undefined {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== ROW_VERSION) return
  if (!('rows' in value) || !Array.isArray(value.rows) || !validRuns(value.rows, kinds)) return
  const cells: ZoneCell[] = []
  for (const [y, x, length, kind, density, seed] of value.rows) {
    for (let offset = 0; offset < length; offset++) cells.push({ x: x + offset, y, kind, density, seed })
  }
  return cells
}

/** Legacy arrays keep the last valid entry per cell. Reject malformed packs as a unit. */
export function decodeSceneryZones(value: unknown, environmentId: TrackEnvironmentId = 'grass'): SceneryZones | undefined {
  const kinds = zoneKindsForEnvironment(environmentId)
  if (!Array.isArray(value)) return unpackZones(value, kinds)
  if (value.length > MAX_ZONE_CELLS) return
  const cells: ZoneCell[] = []
  for (const entry of value) {
    const cell = readZoneCell(entry)
    if (cell && kinds.includes(cell.kind)) cells.push(cell)
  }
  if (!cells.length) return
  return ordered(cells) ? cells : canonicalCells(cells)
}

/** Trusted editor arrays share untouched cells across undo snapshots. Imports always use the decoder above. */
export function normalizeEditorZones(cells: SceneryZones, environment: TrackEnvironmentId): SceneryZones {
  const kinds = zoneKindsForEnvironment(environment)
  for (const cell of cells) {
    if (!validZoneCell(cell) || !kinds.includes(cell.kind)) return []
  }
  return ordered(cells) ? cells : canonicalCells(cells)
}
