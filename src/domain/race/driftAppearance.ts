import type { Track, Tree } from '@/domain/model'
import { nestedAppearances, nonEmptyAppearance, type EnvironmentAppearance } from '@/domain/track/environmentAppearance'
import { decodeSceneryZones } from '@/domain/track/sceneryZonesCodec'
import { normalizeAuthoredSceneryTransform } from '@/domain/track/sceneryTransform'
import { decodeTexturePaint } from '@/domain/track/texturePaintCodec'
import { isSceneryPosition, normalizeSceneryProps, normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { isTreeSeason } from '@/domain/track/treeSeason'

export const DEFAULT_DRIFT_ENVIRONMENT = 'cityscape'
const MAX_TREES = 5_000

export type DriftAppearance = Partial<Pick<Track,
  'environmentId' | 'texturePaint' | 'sceneryZones' | 'cityscapeAppearance' | 'desertAppearance' |
  'kidsRoomAppearance' | 'scenery' | 'trees'>>

export function driftAppearance(source: DriftAppearance): DriftAppearance {
  const { environmentId, scenery, trees } = source
  return {
    ...(environmentId && environmentId !== DEFAULT_DRIFT_ENVIRONMENT ? { environmentId } : {}),
    ...nonEmptyAppearance(source),
    ...nestedAppearances(source, nonEmptyAppearance),
    ...(scenery?.length ? { scenery } : {}),
    ...(trees?.length ? { trees } : {}),
  }
}

function assertAppearanceRecord(value: unknown): asserts value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('Invalid Drift appearance')
}

function readGrid<T>(value: unknown, decode: (value: unknown) => readonly T[] | undefined): readonly T[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new TypeError('Invalid Drift appearance grid')
  const decoded = decode(value)
  if ((decoded?.length ?? 0) !== value.length) throw new TypeError('Invalid Drift appearance grid')
  return decoded
}

function readAppearance(value: unknown, environmentId: TrackEnvironmentId): EnvironmentAppearance {
  if (value === undefined) return {}
  assertAppearanceRecord(value)
  const { texturePaint, sceneryZones } = value
  const paint = readGrid(texturePaint, decodeTexturePaint)
  const zones = readGrid(sceneryZones, cells => decodeSceneryZones(cells, environmentId))
  return { ...(paint ? { texturePaint: paint } : {}), ...(zones ? { sceneryZones: zones } : {}) }
}

function readEnvironment(value: unknown): TrackEnvironmentId {
  if (value === undefined) return DEFAULT_DRIFT_ENVIRONMENT
  const environment = normalizeTrackEnvironmentId(value)
  if (environment !== value) throw new TypeError('Invalid Drift environment')
  return environment
}

function readScenery(value: unknown): DriftAppearance['scenery'] {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new TypeError('Invalid Drift scenery')
  const scenery = normalizeSceneryProps(value)
  if (scenery.length !== value.length) throw new TypeError('Invalid Drift scenery')
  return scenery.map((prop, index) => {
    const raw: unknown = value[index]
    assertAppearanceRecord(raw)
    const { rotation, scale, variant, facing } = raw
    const transform = normalizeAuthoredSceneryTransform({ rotation, scale, variant, facing }, prop.kind)
    if (!transform) throw new TypeError('Invalid Drift scenery style')
    return { ...prop, ...transform }
  })
}

function readTree(value: unknown): Tree {
  assertAppearanceRecord(value)
  const { x, y, rotation, scale, variant, facing, season } = value
  if (typeof x !== 'number' || typeof y !== 'number' || !isSceneryPosition({ x, y })) {
    throw new TypeError('Invalid Drift tree coordinates')
  }
  const transform = normalizeAuthoredSceneryTransform({ rotation, scale, variant, facing })
  if (!transform || (season !== undefined && !isTreeSeason(season))) throw new TypeError('Invalid Drift tree style')
  return { x, y, ...transform, ...(season && season !== 'summer' ? { season } : {}) }
}

function readTrees(value: unknown): DriftAppearance['trees'] {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_TREES) throw new TypeError('Invalid Drift trees')
  return Array.from(value, readTree)
}

/** Unlike regular import, reject damaged artwork before a private course can be rewritten. */
export function normalizeDriftAppearance(source: Record<string, unknown>): DriftAppearance {
  const environmentId = readEnvironment(source.environmentId)
  const scenery = readScenery(source.scenery)
  const trees = readTrees(source.trees)
  return driftAppearance({
    environmentId,
    ...readAppearance(source, 'grass'),
    cityscapeAppearance: readAppearance(source.cityscapeAppearance, 'cityscape'),
    desertAppearance: readAppearance(source.desertAppearance, 'desert'),
    kidsRoomAppearance: readAppearance(source.kidsRoomAppearance, 'kids-room'),
    ...(scenery ? { scenery } : {}),
    ...(trees ? { trees } : {}),
  })
}
