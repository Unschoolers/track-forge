import { validDriftRules } from '../race/driftRules'
import { isRoadDecoration } from './roadDecoration'
import { isTreeSeason } from '@/domain/track/treeSeason'
import { authoredSceneryFacing, isSceneryVariant, normalizeSceneryTransform, type SceneryTransform } from '@/domain/track/sceneryTransform'
import { MAX_SCENERY_PROPS, normalizeSceneryProps, normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { normalizeTrackCreator } from '@/domain/track/trackCreator'
import { normalizeRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import {
  asTrackId,
  normalizeRouteKind,
  isLightingMode,
  isSurfaceId,
  type Anchor,
  type RoadSplit,
  type Track,
  type TrackPoint,
  type RoadStructure,
  type TrackStart,
  type Tree,
} from '@/domain/model'
import { normalizeTerrain } from '@/domain/terrain/terrainField'
import { decodeInboxChallengeOrigin } from '@/domain/progression/inboxChallengeOrigin'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { isTrackShortCode, normalizeTrackTags } from '@/domain/track/trackDiscovery'
import { splitSectionReferencesValid } from './roadSplits'
import { MAX_ROAD_CONTROLS, MAX_ROAD_SPLITS } from './roadSplitLimits'
import { unpackStoredCourse } from './splitStorage'
import { decodeTexturePaint } from './texturePaintCodec'
import { decodeSceneryZones } from './sceneryZonesCodec'
import type { EnvironmentAppearance } from './environmentAppearance'
import type { TrackEnvironmentId } from './trackEnvironmentId'

export const TRACK_EXPORT_FORMAT = 'trackforge-track'
export const TRACK_EXPORT_FORMAT_VERSION = 1
export const JUMP_TRACK_EXPORT_FORMAT_VERSION = 3
export const LEVEL_TWO_TERRAIN_EXPORT_FORMAT_VERSION = 5
export const SPLIT_TRACK_EXPORT_FORMAT_VERSION = 7
export const DRIFT_TRACK_EXPORT_FORMAT_VERSION = 9
export const MAX_TRACK_EXPORT_CHARS = 2_000_000
const MAX_POINT_ID_LENGTH = 64

interface LegacyTrackElevation {
  readonly firstSegment: number
  readonly secondSegment: number
  readonly upperSegment: number
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

/** New file versions ensure older clients reject jumps rather than flattening them. */
export function trackHasJumpRamps(value: unknown): boolean {
  const points = object(value)?.points
  return Array.isArray(points) && points.some(point => object(point)?.structure === 'jump')
}

export function trackHasDrift(track: unknown): boolean {
  return object(track)?.drift !== undefined
}

export function trackExportFormatVersion(track: unknown): number {
  if (trackHasDrift(track)) return DRIFT_TRACK_EXPORT_FORMAT_VERSION
  if (trackHasRoadSplits(track)) return SPLIT_TRACK_EXPORT_FORMAT_VERSION
  return trackHasLevelTwoHills(track)
    ? LEVEL_TWO_TERRAIN_EXPORT_FORMAT_VERSION
    : trackHasJumpRamps(track) ? JUMP_TRACK_EXPORT_FORMAT_VERSION : TRACK_EXPORT_FORMAT_VERSION
}

export function trackHasRoadSplits(value: unknown): boolean {
  const splits = object(value)?.splits
  return splits !== undefined && (!Array.isArray(splits) || splits.length > 0)
}

/** Level-two hills need a newer envelope so older clients cannot flatten them. */
export function trackHasLevelTwoHills(value: unknown): boolean {
  const terrain = object(object(value)?.terrain)
  const cells = terrain?.cells
  return Array.isArray(cells) && cells.some(cell => {
    const item = object(cell)
    return item?.kind === 'hill' && item.level === 2
  })
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

interface DecodedTrackPoint {
  readonly point: TrackPoint
  readonly hasStructure: boolean
}

function authoredStructure(value: unknown): RoadStructure | undefined {
  return value === 'surface' || value === 'overpass' || value === 'jump' ? value : undefined
}

function decodePoint(
  value: unknown,
  index: number,
): DecodedTrackPoint | undefined {
  const item = object(value)
  if (
    !item ||
    !finite(item.x) ||
    !finite(item.y) ||
    !isSurfaceId(item.surface)
  ) {
    return undefined
  }
  const id =
    typeof item.id === 'string' && item.id.trim().length > 0
      ? item.id.trim().slice(0, MAX_POINT_ID_LENGTH)
      : `point-${index}`
  const curve = item.curve === 'corner' ? 'corner' : 'smooth'
  const rawTension = finite(item.tension) ? item.tension : 0.5
  const explicitStructure = authoredStructure(item.structure)
  const structure = explicitStructure ?? (item.elevation === 'overhead' ? 'overpass' : 'surface')
  return {
    point: {
      x: item.x,
      y: item.y,
      surface: item.surface,
      id,
      curve,
      tension: Math.max(0, Math.min(1, rawTension)),
      structure,
    },
    hasStructure: explicitStructure !== undefined,
  }
}

function decodeAnchor(value: unknown): Anchor | undefined {
  const anchor = object(value)
  if (!anchor || !boundedId(anchor.sectionId) || !finite(anchor.fraction) ||
    anchor.fraction < 0 || anchor.fraction > 1) return undefined
  return { sectionId: anchor.sectionId, fraction: anchor.fraction }
}

function boundedId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_POINT_ID_LENGTH && value === value.trim()
}

function decodeSplit(value: unknown, remainingControls: number): RoadSplit | undefined {
  const raw = object(value)
  if (!raw || !boundedId(raw.id) || !Array.isArray(raw.interior) ||
    raw.interior.length === 0 || raw.interior.length > remainingControls) return undefined
  const entry = decodeAnchor(raw.entry)
  const exit = decodeAnchor(raw.exit)
  if (!entry || !exit) return undefined
  const interior = decodeSplitInterior(raw.interior)
  return interior ? { id: raw.id, entry, exit, interior } : undefined
}

function decodeSplitInterior(raw: readonly unknown[]): readonly TrackPoint[] | undefined {
  const interior: TrackPoint[] = []
  for (const [index, source] of raw.entries()) {
    const interiorPoint = object(source)
    if (interiorPoint?.structure !== undefined && interiorPoint.structure !== 'surface') return undefined
    const control = decodePoint(source, index)?.point
    if (control?.structure !== 'surface') return undefined
    interior.push(control)
  }
  return interior
}

function decodeSplits(item: Record<string, unknown>, points: readonly TrackPoint[]): readonly RoadSplit[] | undefined {
  if (item.splits === undefined) return []
  if (!Array.isArray(item.splits) || item.splits.length > MAX_ROAD_SPLITS) return undefined
  if (item.splits.length === 0) return []
  if (!Array.isArray(item.points) || item.points.some(point => !boundedId(object(point)?.id))) return undefined
  const splits: RoadSplit[] = []
  const seen = new Set<string>()
  let remaining = MAX_ROAD_CONTROLS - points.length
  for (const raw of item.splits) {
    const split = decodeSplit(raw, remaining)
    if (!split || seen.has(split.id)) return undefined
    remaining -= split.interior.length
    seen.add(split.id)
    splits.push(split)
  }
  return splitSectionReferencesValid(points, splits) ? splits : undefined
}

function decodeStart(value: unknown): TrackStart {
  const item = object(value)
  return {
    ratio:
      item && finite(item.ratio)
        ? Math.max(0, Math.min(0.999_999, item.ratio))
        : 0,
    reversed: item?.reversed === true,
  }
}

function decodeTree(value: unknown): Tree | undefined {
  const item = object(value)
  if (!item || !finite(item.x) || !finite(item.y)) return undefined
  const transform = normalizeSceneryTransform({ rotation: item.rotation, scale: item.scale })
  if (!transform || (item.season !== undefined && !isTreeSeason(item.season))) return undefined
  return { x: item.x, y: item.y, ...transform, ...(item.season !== undefined && item.season !== 'summer' ? { season: item.season } : {}) }
}

function decodeElevation(value: unknown): LegacyTrackElevation | undefined {
  const item = object(value)
  if (
    !item ||
    !Number.isInteger(item.firstSegment) ||
    !Number.isInteger(item.secondSegment) ||
    !Number.isInteger(item.upperSegment)
  ) {
    return undefined
  }
  const firstSegment = Math.min(
    item.firstSegment as number,
    item.secondSegment as number,
  )
  const secondSegment = Math.max(
    item.firstSegment as number,
    item.secondSegment as number,
  )
  const upperSegment = item.upperSegment as number
  if (
    firstSegment < 0 ||
    firstSegment === secondSegment ||
    (upperSegment !== firstSegment && upperSegment !== secondSegment)
  ) {
    return undefined
  }
  return { firstSegment, secondSegment, upperSegment }
}

function normalizeName(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, 32)
    : ''
}

function decodeLighting(item: Record<string, unknown>): Track['lighting'] {
  if (isLightingMode(item.lighting)) return item.lighting
  return isLightingMode(item.timeOfDay) ? item.timeOfDay : 'day'
}

interface DecodedTrackContent {
  readonly name: string
  readonly points: readonly TrackPoint[]
  readonly trees: readonly Tree[]
  readonly tags: Track['tags']
  readonly shortCode: Track['shortCode']
  readonly creator: Track['creator']
  readonly creatorChallenge: Track['creatorChallenge']
  readonly splits: readonly RoadSplit[]
}

function importedProvenance(item: Record<string, unknown>, hasGhost: boolean): Pick<Track, 'signedSource' | 'signedChallengeSource' | 'inboxChallengeOrigin' | 'inboxCourse'> {
  if (item.origin !== 'imported') return {}
  const inboxChallengeOrigin = decodeInboxChallengeOrigin(item, hasGhost)
  return {
    ...(item.inboxCourse === true && !hasGhost && typeof item.signedSource === 'string' ? { inboxCourse: true as const } : {}),
    ...(typeof item.signedSource === 'string' && item.signedSource.length <= MAX_TRACK_EXPORT_CHARS
      ? { signedSource: item.signedSource } : {}),
    ...(typeof item.signedChallengeSource === 'string' && item.signedChallengeSource.length <= MAX_TRACK_EXPORT_CHARS
      ? { signedChallengeSource: item.signedChallengeSource } : {}),
    ...(inboxChallengeOrigin ? { inboxChallengeOrigin } : {}),
  }
}

function buildTrack(
  item: Record<string, unknown>,
  id: string,
  now: number,
  { name, points, trees, tags, shortCode, creator, creatorChallenge, splits }: DecodedTrackContent,
): Track {
  return {
    id: asTrackId(id),
    name,
    ...trackMetadata(item, { tags, shortCode, creator, creatorChallenge }),
    version: 8,
    points,
    ...(splits.length ? { splits } : {}),
    routeKind: normalizeRouteKind(item.routeKind),
    ...(Array.isArray(item.recoveryCheckpoints) ? {
      recoveryCheckpoints: normalizeRecoveryCheckpoints(item.recoveryCheckpoints),
    } : {}),
    ...(typeof item.autoCheckpoints === 'boolean' ? { autoCheckpoints: item.autoCheckpoints } : {}),
    trees,
    terrain: normalizeTerrain(item.terrain),
    start: decodeStart(item.start),
    environmentId: normalizeTrackEnvironmentId(item.environmentId),
    scenery: normalizeSceneryProps(item.scenery),
    ...(creatorChallenge ? { creatorChallenge } : {}),
    ...(finite(item.raceRevision) && item.raceRevision >= 0 ? { raceRevision: item.raceRevision } : {}),
    lighting: decodeLighting(item),
    createdAt: finite(item.createdAt) ? item.createdAt : now,
    updatedAt: finite(item.updatedAt) ? item.updatedAt : now,
  }
}

type DecodedTrackMetadata = Pick<DecodedTrackContent, 'tags' | 'shortCode' | 'creator' | 'creatorChallenge'>

function trackMetadata(item: Record<string, unknown>, metadata: DecodedTrackMetadata) {
  const { tags, shortCode, creator, creatorChallenge } = metadata
  return {
    ...(tags ? { tags } : {}),
    ...(shortCode ? { shortCode } : {}),
    ...(creator ? { creator } : {}),
    ...(item.origin === 'imported' || item.origin === 'seeded' || item.origin === 'local' ? { origin: item.origin } as const : {}),
    ...importedProvenance(item, creatorChallenge !== undefined),
  }
}

function decodeTrackPoints(item: Record<string, unknown>, source: readonly unknown[]): readonly TrackPoint[] | undefined {
  const points = source.map(decodePoint)
  if (points.some(point => point === undefined)) return undefined
  const rawElevations = Array.isArray(item.elevations) ? item.elevations : []
  const elevations = rawElevations
    .map(decodeElevation)
    .filter((elevation) => elevation !== undefined)
  const elevationByCrossing = new Map(elevations.map((elevation) => [
    `${elevation.firstSegment}:${elevation.secondSegment}`,
    elevation.upperSegment,
  ]))
  const upperSegments = new Set(elevationByCrossing.values())
  const normalizedPoints = points.filter(
    (point): point is DecodedTrackPoint => point !== undefined,
  )
  return normalizedPoints.map(
    ({ point, hasStructure }, index): TrackPoint => ({
      ...point,
      structure:
        hasStructure ||
        item.version === 7 ||
        !upperSegments.has(index)
          ? (point.structure ?? 'surface')
          : 'overpass',
    }),
  )
}

function decodeTrackMetadata(item: Record<string, unknown>): DecodedTrackMetadata | undefined {
  const creator = normalizeTrackCreator(item.creator)
  const tags = item.tags === undefined ? undefined : normalizeTrackTags(item.tags)
  const shortCode = item.shortCode === undefined ? undefined : item.shortCode
  if ((item.tags !== undefined && !tags) || (shortCode !== undefined && !isTrackShortCode(shortCode))) return undefined
  const creatorChallenge = item.creatorChallenge === undefined
    ? undefined : decodeCreatorGhostChallenge(item.creatorChallenge)
  if (item.creatorChallenge !== undefined && !creatorChallenge) return undefined
  return { tags, shortCode, creator, creatorChallenge }
}

function withDriftRules(track: Track, item: Record<string, unknown>): Track | undefined {
  if (item.drift === undefined) return track
  const route = item.routeKind
  if (route !== 'circuit' && route !== 'point-to-point') return undefined
  if (!validDriftRules(item.drift, route) || !flatDriftRoad(track)) return undefined
  const { seconds, laps } = item.drift
  return { ...track, drift: { seconds, laps } }
}

function flatDriftRoad(track: Track): boolean {
  if (track.splits?.length || track.terrain.cells.length || track.start?.ratio || track.start?.reversed ||
      track.creatorChallenge || track.lighting !== 'day') return false
  return track.points.every(point => point.surface === 'street' && (!point.structure || point.structure === 'surface') &&
    (point.curve ?? 'smooth') === 'smooth' && (point.tension ?? 0.5) === 0.5)
}

function decodeTrack(value: unknown, now: number): Track | undefined {
  const item = object(unpackStoredCourse(value))
  if (!item || typeof item.id !== 'string' || !item.id.trim() || !Array.isArray(item.points)) return undefined
  const name = normalizeName(item.name)
  const points = decodeTrackPoints(item, item.points)
  const metadata = decodeTrackMetadata(item)
  const trees = (Array.isArray(item.trees) ? item.trees : []).map(decodeTree)
  if (!name || !points || !metadata || trees.some(tree => tree === undefined)) return undefined
  const splits = decodeSplits(item, points)
  if (!splits) return undefined
  return withDriftRules(buildTrack(
    item,
    item.id,
    now,
    {
      name,
      points,
      trees: trees.filter((tree): tree is Tree => tree !== undefined),
      splits,
      ...metadata,
    },
  ), item)
}

/** Apply only whitelisted cosmetics after the core decoder has validated every
 * point. It preserves source order, including during legacy elevation migration. */
function decoratedPoints(points: readonly TrackPoint[], raw: unknown): readonly TrackPoint[] {
  if (!Array.isArray(raw)) return points
  let decorated: TrackPoint[] | undefined
  for (const [index, point] of points.entries()) {
    const decoration = object(raw[index])?.decoration
    if (decoration === undefined || !isRoadDecoration(decoration)) continue
    decorated ??= [...points]
    decorated[index] = { ...point, decoration }
  }
  return decorated ?? points
}

function decorateSplitInteriors(splits: Track['splits'], raw: unknown): Track['splits'] {
  if (!splits || !Array.isArray(raw)) return splits
  let decorated: RoadSplit[] | undefined
  for (const [index, split] of splits.entries()) {
    const interior = decoratedPoints(split.interior, object(raw[index])?.interior)
    if (interior === split.interior) continue
    decorated ??= [...splits]
    decorated[index] = { ...split, interior }
  }
  return decorated ?? splits
}

function sceneryItemWithAppearance<T extends SceneryTransform>(item: T, source: unknown): T {
  const raw = object(source)
  const variant = isSceneryVariant(raw?.variant) ? raw.variant : item.variant
  const facing = authoredSceneryFacing('kind' in item ? item.kind : undefined, raw?.facing) ?? item.facing
  if (variant === item.variant && facing === item.facing) return item
  return { ...item, ...(variant !== undefined ? { variant } : {}), ...(facing !== undefined ? { facing } : {}) }
}

function withSceneryAppearance<T extends SceneryTransform>(items: readonly T[], source: unknown): readonly T[] {
  if (!Array.isArray(source)) return items
  let styled: T[] | undefined
  for (const [index, item] of items.entries()) {
    const next = sceneryItemWithAppearance(item, source[index])
    if (next === item) continue
    styled ??= [...items]
    styled[index] = next
  }
  return styled ?? items
}

function decodedPropSources(raw: unknown, decodedCount: number): readonly unknown[] {
  if (!Array.isArray(raw)) return []
  const source = raw.slice(0, MAX_SCENERY_PROPS)
  // Private library loads can drop malformed props. Use the same filter to
  // keep each surviving prop aligned with its own appearance.
  return decodedCount === source.length ? source : source.filter(entry => normalizeSceneryProps([entry]).length > 0)
}

function withRoadSceneryAppearance(track: Track, raw: Record<string, unknown> | undefined): Track {
  const points = decoratedPoints(track.points, raw?.points)
  const splits = decorateSplitInteriors(track.splits, raw?.splits)
  const trees = withSceneryAppearance(track.trees, raw?.trees)
  const scenery = track.scenery && withSceneryAppearance(track.scenery, decodedPropSources(raw?.scenery, track.scenery.length))
  if (points === track.points && splits === track.splits && trees === track.trees && scenery === track.scenery) return track
  return { ...track, points, trees, ...(splits ? { splits } : {}), ...(scenery ? { scenery } : {}) }
}

function decodeEnvironmentAppearance(value: unknown, environment: TrackEnvironmentId): EnvironmentAppearance | undefined {
  const raw = object(value)
  const texturePaint = decodeTexturePaint(raw?.texturePaint)
  const sceneryZones = decodeSceneryZones(raw?.sceneryZones, environment)
  if (!texturePaint && !sceneryZones) return
  return { ...(texturePaint ? { texturePaint } : {}), ...(sceneryZones ? { sceneryZones } : {}) }
}

export function withTrackAppearance(track: Track, source: unknown): Track {
  const raw = object(source)
  const styled = withRoadSceneryAppearance(track, raw)
  const meadow = decodeEnvironmentAppearance(raw, 'grass')
  const cityscapeAppearance = decodeEnvironmentAppearance(raw?.cityscapeAppearance, 'cityscape')
  const desertAppearance = decodeEnvironmentAppearance(raw?.desertAppearance, 'desert')
  const kidsRoomAppearance = decodeEnvironmentAppearance(raw?.kidsRoomAppearance, 'kids-room')
  if (!meadow && !cityscapeAppearance && !desertAppearance && !kidsRoomAppearance) return styled
  return {
    ...styled,
    ...meadow,
    ...(cityscapeAppearance ? { cityscapeAppearance } : {}),
    ...(desertAppearance ? { desertAppearance } : {}),
    ...(kidsRoomAppearance ? { kidsRoomAppearance } : {}),
  }
}

function decodeAuthoredTrack(value: unknown, now: number): Track | undefined {
  const source = unpackStoredCourse(value)
  const track = decodeTrack(source, now)
  return track && withTrackAppearance(track, source)
}

// The replay compiler imports the core decoder only. Visual extensions stay
// outside the executable that determines physics compatibility.
export { decodeTrack as decodeRaceTrack, decodeAuthoredTrack as decodeTrack }
