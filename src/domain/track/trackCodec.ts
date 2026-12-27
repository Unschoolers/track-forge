import { isRoadDecoration } from './roadDecoration'
import { isTreeSeason } from '@/domain/track/treeSeason'
import { normalizeSceneryTransform } from '@/domain/track/sceneryTransform'
import { normalizeSceneryProps, normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { normalizeTrackCreator } from '@/domain/track/trackCreator'
import { normalizeRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import {
  asTrackId,
  normalizeRouteKind,
  isLightingMode,
  isSurfaceId,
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

export const TRACK_EXPORT_FORMAT = 'trackforge-track'
export const TRACK_EXPORT_FORMAT_VERSION = 1
export const JUMP_TRACK_EXPORT_FORMAT_VERSION = 3
export const LEVEL_TWO_TERRAIN_EXPORT_FORMAT_VERSION = 5
export const MAX_TRACK_EXPORT_CHARS = 2_000_000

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

export function trackExportFormatVersion(track: unknown): number {
  return trackHasLevelTwoHills(track)
    ? LEVEL_TWO_TERRAIN_EXPORT_FORMAT_VERSION
    : trackHasJumpRamps(track) ? JUMP_TRACK_EXPORT_FORMAT_VERSION : TRACK_EXPORT_FORMAT_VERSION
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
      ? item.id.trim().slice(0, 64)
      : `point-${index}`
  const curve = item.curve === 'corner' ? 'corner' : 'smooth'
  const rawTension = finite(item.tension) ? item.tension : 0.5
  const hasStructure =
    item.structure === 'surface' || item.structure === 'overpass' || item.structure === 'jump'
  const structure: RoadStructure =
    item.structure === 'surface' || item.structure === 'overpass' || item.structure === 'jump'
      ? item.structure
      : item.elevation === 'overhead'
        ? 'overpass'
        : 'surface'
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
    hasStructure,
  }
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
  { name, points, trees, tags, shortCode, creator, creatorChallenge }: DecodedTrackContent,
): Track {
  return {
    id: asTrackId(id),
    name,
    ...(tags ? { tags } : {}),
    ...(shortCode ? { shortCode } : {}),
    ...(creator ? { creator } : {}),
    ...(item.origin === 'imported' || item.origin === 'seeded' || item.origin === 'local' ? { origin: item.origin } : {}),
    ...importedProvenance(item, creatorChallenge !== undefined),
    version: 8,
    points,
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

function decodeTrack(value: unknown, now: number): Track | undefined {
  const item = object(value)
  if (!item || typeof item.id !== 'string' || !item.id.trim() || !Array.isArray(item.points)) {
    return undefined
  }
  const name = normalizeName(item.name)
  const points = item.points.map(decodePoint)
  const rawTrees = Array.isArray(item.trees) ? item.trees : []
  const trees = rawTrees.map(decodeTree)
  const rawElevations = Array.isArray(item.elevations) ? item.elevations : []
  const elevations = rawElevations
    .map(decodeElevation)
    .filter((elevation) => elevation !== undefined)
  const elevationByCrossing = new Map(elevations.map((elevation) => [
    `${elevation.firstSegment}:${elevation.secondSegment}`,
    elevation.upperSegment,
  ]))
  const upperSegments = new Set(elevationByCrossing.values())
  if (
    name.length === 0 ||
    points.some((point) => point === undefined) ||
    trees.some((tree) => tree === undefined)
  ) {
    return undefined
  }
  const normalizedPoints = points.filter(
    (point): point is DecodedTrackPoint => point !== undefined,
  )
  const migratedPoints = normalizedPoints.map(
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
  const creator = normalizeTrackCreator(item.creator)
  const tags = item.tags === undefined ? undefined : normalizeTrackTags(item.tags)
  const shortCode = item.shortCode === undefined ? undefined : item.shortCode
  if ((item.tags !== undefined && !tags) || (shortCode !== undefined && !isTrackShortCode(shortCode))) return undefined
  const creatorChallenge = item.creatorChallenge === undefined
    ? undefined : decodeCreatorGhostChallenge(item.creatorChallenge)
  if (item.creatorChallenge !== undefined && !creatorChallenge) return undefined
  return buildTrack(
    item,
    item.id,
    now,
    {
      name,
      points: migratedPoints,
      trees: trees.filter((tree): tree is Tree => tree !== undefined),
      tags,
      shortCode,
      creator,
      creatorChallenge,
    },
  )
}

/** Apply only whitelisted cosmetics after the core decoder has validated every
 * point. It preserves source order, including during legacy elevation migration. */
export function withTrackAppearance(track: Track, source: unknown): Track {
  const raw = object(source)?.points
  if (!Array.isArray(raw)) return track
  let points: TrackPoint[] | undefined
  for (const [index, point] of track.points.entries()) {
    const decoration = object(raw[index])?.decoration
    if (decoration === undefined || !isRoadDecoration(decoration)) continue
    points ??= [...track.points]
    points[index] = { ...point, decoration }
  }
  return points ? { ...track, points } : track
}

function decodeAuthoredTrack(value: unknown, now: number): Track | undefined {
  const track = decodeTrack(value, now)
  return track && withTrackAppearance(track, value)
}

// The replay compiler imports the core decoder only. Visual extensions stay
// outside the executable that determines physics compatibility.
export { decodeTrack as decodeRaceTrack, decodeAuthoredTrack as decodeTrack }
