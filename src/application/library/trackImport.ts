import { GAME_NAME } from '@/domain/gameBrand'
import { TERRAIN_LIMITS, WORLD_ELEVATION } from '@/domain/config'
import { TERRAIN_KINDS, type CreatorGhostChallenge, type Track, type Vector2 } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { CrossingWorkLimitError } from '@/domain/track/crossings'
import { roadPointsForPreview } from '@/domain/track/roadLength'
import { isRecoveryCheckpointRatio, MAX_RECOVERY_CHECKPOINTS } from '@/domain/track/recoveryCheckpoints'
import { MAX_SCENERY_PROPS, normalizeSceneryProps } from '@/domain/track/trackEnvironment'
import { MAX_ROAD_CONTROLS } from '@/domain/track/roadSplitLimits'
import { decodeRaceTrack, withTrackAppearance, MAX_TRACK_EXPORT_CHARS, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { mixedDriftGeometry } from '@/domain/race/mixedDriftLayout'
import { roadSplitValidationMessage } from '@/domain/track/roadSplits'
import {
  SIGNED_TRACK_FORMAT_VERSION,
  SIGNED_DRIFT_TRACK_FORMAT_VERSION,
  SIGNED_JUMP_TRACK_FORMAT_VERSION,
  SIGNED_LEVEL_TWO_TERRAIN_FORMAT_VERSION,
  SIGNED_SPLIT_TRACK_FORMAT_VERSION,
  SIGNED_TRACK_REPLY_FORMAT,
  SIGNED_TRACK_REPLY_FORMAT_VERSION,
  verifySignedTrackReply,
  verifyTrackSignature,
} from './trackSignature'

export type TrackImportResult =
  | { readonly ok: true; readonly track: Track; readonly signedSource?: string; readonly signedChallengeSource?: string }
  | { readonly ok: false; readonly message: string }

const MAX_TREES = 5_000
export const MAX_CROSSING_PAIR_CHECKS = 100_000
const SIGNED_TRACK_VERSIONS: readonly unknown[] = [SIGNED_TRACK_FORMAT_VERSION, SIGNED_DRIFT_TRACK_FORMAT_VERSION,
  SIGNED_JUMP_TRACK_FORMAT_VERSION, SIGNED_SPLIT_TRACK_FORMAT_VERSION, SIGNED_LEVEL_TWO_TERRAIN_FORMAT_VERSION]

function coordinatesInBounds(point: Vector2): boolean {
  return Math.abs(point.x) <= 10_000_000 && Math.abs(point.y) <= 10_000_000
}
function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function validTerrainCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= TERRAIN_LIMITS.minimumCoordinate && value <= TERRAIN_LIMITS.maximumCoordinate
}

/** Shared exports must not silently erase malformed authored terrain. */
function validSharedTerrain(value: unknown): boolean {
  if (value === undefined) return true // older exports can omit terrain
  const input = object(value)
  if (!input || !Array.isArray(input.cells)) return false
  if (input.cellSize !== undefined && input.cellSize !== WORLD_ELEVATION.cellSize) return false
  if (input.cells.length > TERRAIN_LIMITS.maximumCells) return false
  const occupied = new Set<string>()
  for (const raw of input.cells) {
    const cell = object(raw)
    if (!cell || !validTerrainCoordinate(cell.column) || !validTerrainCoordinate(cell.row) ||
        !TERRAIN_KINDS.some(kind => kind === cell.kind) ||
        (cell.kind === 'hill' && cell.level !== undefined && cell.level !== 1 && cell.level !== 2) ||
        (cell.kind === 'water' && Object.hasOwn(cell, 'level'))) return false
    const key = `${cell.column}:${cell.row}`
    if (occupied.has(key)) return false
    occupied.add(key)
  }
  return true
}

/** Legacy elevation metadata is accepted only when every crossing can migrate intact. */
function validLegacyElevations(value: unknown, segmentCount: number): boolean {
  if (value === undefined) return true
  if (!Array.isArray(value)) return false
  const crossings = new Map<string, number>()
  for (const raw of value) {
    const elevation = object(raw)
    if (!elevation) return false
    const { firstSegment: first, secondSegment: second, upperSegment: upper } = elevation
    if (typeof first !== 'number' || !Number.isInteger(first) ||
        typeof second !== 'number' || !Number.isInteger(second)) return false
    if (first < 0 || second < 0 || first >= segmentCount || second >= segmentCount ||
        first === second || (upper !== first && upper !== second)) return false
    const key = first < second ? `${first}:${second}` : `${second}:${first}`
    const previous = crossings.get(key)
    if (previous !== undefined && previous !== upper) return false
    crossings.set(key, upper)
  }
  return true
}

/** Shared-file imports are treated as untrusted; the library supplies a fresh ID. */
export function parseTrackImport(content: string): TrackImportResult {
  const parsed = parseTrackFile(content)
  return parsed.ok ? decodeAuthoredExport(parsed.envelope) : parsed
}

function parseTrackFile(content: string):
  { readonly ok: true; readonly envelope: Record<string, unknown> } | { readonly ok: false; readonly message: string } {
  if (content.length > MAX_TRACK_EXPORT_CHARS) {
    return { ok: false, message: 'Track file is too large to import.' }
  }
  let parsed: unknown
  try { parsed = JSON.parse(content) as unknown }
  catch { return { ok: false, message: 'Invalid track JSON file.' } }
  const envelope = object(parsed)
  return envelope?.format === TRACK_EXPORT_FORMAT || envelope?.format === SIGNED_TRACK_REPLY_FORMAT
    ? { ok: true, envelope }
    : { ok: false, message: `Not a supported ${GAME_NAME} export.` }
}

async function parseSharedTrackImport(content: string): Promise<TrackImportResult> {
  const parsed = parseTrackFile(content)
  if (!parsed.ok) return parsed
  const { envelope } = parsed
  if (envelope.format === SIGNED_TRACK_REPLY_FORMAT &&
      envelope.formatVersion === SIGNED_TRACK_REPLY_FORMAT_VERSION) {
    return parseSignedReply(envelope, content)
  }
  if (!SIGNED_TRACK_VERSIONS.includes(envelope.formatVersion)) return decodeTrackExport(envelope)
  if (!globalThis.crypto?.subtle) return { ok: false, message: 'Track signature verification is unavailable on this device.' }
  if (!await verifyTrackSignature(envelope)) {
    return { ok: false, message: 'Invalid track signature. The original file is required.' }
  }
  const decoded = decodeTrackPayload(envelope.track)
  return decoded.ok ? { ...decoded, signedSource: content } : decoded
}

async function parseSignedReply(envelope: Record<string, unknown>, content: string): Promise<TrackImportResult> {
  if (!globalThis.crypto?.subtle) return { ok: false, message: 'Track signature verification is unavailable on this device.' }
  if (!await verifySignedTrackReply(envelope)) {
    return { ok: false, message: 'Invalid track reply signature. The original file is required.' }
  }
  const signedOriginal = envelope.original
  if (typeof signedOriginal !== 'string') return { ok: false, message: 'The signed track reply is invalid or incomplete.' }
  const original = await parseSharedTrackImport(signedOriginal)
  const challenge = decodeCreatorGhostChallenge(envelope.creatorChallenge)
  if (!original.ok || !original.signedSource || !challenge || original.track.drift) {
    return { ok: false, message: 'The signed track reply is invalid or incomplete.' }
  }
  if (original.track.routeKind === 'point-to-point' && challenge.laps !== 1) {
    return { ok: false, message: 'A point-to-point creator ghost must use a single run.' }
  }
  return { ok: true,
    track: { ...original.track, creatorChallenge: challenge, signedChallengeSource: content },
    signedSource: original.signedSource,
    signedChallengeSource: content,
  }
}

function decodeTrackExport(parsed: unknown): TrackImportResult {
  const envelope = object(parsed)
  if (envelope?.format !== TRACK_EXPORT_FORMAT || envelope.formatVersion !== trackExportFormatVersion(envelope.track) ||
      Object.hasOwn(envelope, 'signature')) {
    return { ok: false, message: `Not a supported ${GAME_NAME} export.` }
  }
  if (Object.hasOwn(envelope, 'creatorChallenge')) {
    return { ok: false, message: 'Creator ghost challenges require a signed track file.' }
  }
  const source = object(envelope.track)
  if (!source) return { ok: false, message: 'Track contents are missing.' }
  if (Object.hasOwn(source, 'creatorChallenge')) {
    return { ok: false, message: 'Creator ghost challenges require a signed track file.' }
  }
  return decodeTrackPayload(source)
}

function invalidSharedScenery(scenery: unknown): boolean {
  return scenery !== undefined && (!Array.isArray(scenery) || scenery.length > MAX_SCENERY_PROPS ||
    normalizeSceneryProps(scenery).length !== scenery.length)
}

function invalidSharedCheckpoints(checkpoints: unknown): boolean {
  return checkpoints !== undefined && (!Array.isArray(checkpoints) || checkpoints.length > MAX_RECOVERY_CHECKPOINTS ||
    !checkpoints.every(isRecoveryCheckpointRatio))
}

function hasInvalidSharedGeometry(source: Record<string, unknown>): boolean {
  const { points, trees } = source
  return typeof source.name !== 'string' || !source.name.trim() ||
      !Array.isArray(points) || points.length > MAX_ROAD_CONTROLS ||
      !Array.isArray(trees) || trees.length > MAX_TREES ||
      !validSharedTerrain(source.terrain) ||
      invalidSharedScenery(source.scenery) || invalidSharedCheckpoints(source.recoveryCheckpoints) ||
      (source.autoCheckpoints !== undefined && typeof source.autoCheckpoints !== 'boolean')
}

function decodeTrackPayload(payload: unknown): TrackImportResult {
  const source = object(payload)
  if (!source) return { ok: false, message: 'Track contents are missing.' }
  const creatorChallenge = decodeCreatorGhostChallenge(source.creatorChallenge)
  if (source.creatorChallenge !== undefined && !creatorChallenge) {
    return { ok: false, message: 'The creator ghost challenge is invalid or oversized.' }
  }
  const { points } = source
  if (!validLegacyElevations(source.elevations, Array.isArray(points) ? points.length - 1 : 0)) {
    return { ok: false, message: 'The shared track has invalid legacy crossing elevations.' }
  }
  if (creatorChallenge && source.routeKind === 'point-to-point' && creatorChallenge.laps !== 1) {
    return { ok: false, message: 'A point-to-point creator ghost must use a single run.' }
  }
  if (hasInvalidSharedGeometry(source)) {
    return { ok: false, message: 'The shared track has invalid or oversized geometry.' }
  }
  const track = decodeSharedTrack(source, creatorChallenge)
  if (!track || !validSharedCoordinates(track)) {
    return { ok: false, message: 'The shared track contains invalid coordinates or surfaces.' }
  }
  return preflightSharedTrack(track)
}

function decodeSharedTrack(source: Record<string, unknown>, creatorChallenge: CreatorGhostChallenge | undefined): Track | undefined {
  const now = Date.now()
  const localSource = { ...source }
  delete localSource.signedSource
  delete localSource.signedChallengeSource
  delete localSource.inboxCourse
  delete localSource.inboxChallengeOrigin
  return decodeRaceTrack({
    ...localSource,
    ...(creatorChallenge ? { creatorChallenge } : {}),
    id: 'untrusted-shared-track',
    raceRevision: now,
    createdAt: now,
    updatedAt: now,
  }, now)
}

function validSharedCoordinates(track: Track): boolean {
  return track.points.every(coordinatesInBounds) && track.trees.every(coordinatesInBounds) &&
    !track.splits?.some(split => !split.interior.every(coordinatesInBounds))
}

function preflightSharedTrack(track: Track): TrackImportResult {
  if (track.drift) return preflightSharedDrift(track, track.drift)
  const previewPoints = roadPointsForPreview(track)
  if (previewPoints.length === 0 && track.points.length > 0) {
    return { ok: false, message: 'The shared track is too long to import safely.' }
  }
  try {
    // Crossing candidates depend on road coordinates, never terrain height.
    // Preflight with a work limit before any untrusted circuit reaches storage.
    const terrain = track.splits?.length ? track.terrain : EMPTY_TERRAIN
    const path = buildRoadPath(previewPoints, terrain, MAX_CROSSING_PAIR_CHECKS, track.routeKind, track.start?.reversed)
    const message = roadSplitValidationMessage(track, path)
    if (message) return { ok: false, message }
  } catch (error) {
    if (!(error instanceof CrossingWorkLimitError)) throw error
    return { ok: false, message: 'The shared track has too many overlapping road segments.' }
  }
  return { ok: true, track }
}

function preflightSharedDrift(track: Track, { laps, seconds }: NonNullable<Track['drift']>): TrackImportResult {
  try {
    mixedDriftGeometry(track, laps, seconds)
    return { ok: true, track }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return { ok: false, message: 'Invalid Drift course layout.' }
  }
}

function withAppearance(result: TrackImportResult, envelope: unknown): TrackImportResult {
  if (!result.ok) return result
  const track = withTrackAppearance(result.track, object(envelope)?.track)
  return track === result.track ? result : { ...result, track }
}

function decodeAuthoredExport(envelope: unknown): TrackImportResult {
  return withAppearance(decodeTrackExport(envelope), envelope)
}

async function parseAuthoredImport(content: string): Promise<TrackImportResult> {
  const result = await parseSharedTrackImport(content)
  if (!result.ok) return result
  // This is the exact bounded JSON already validated above. Replies inherit
  // artwork exclusively from the verified original, never from the reply.
  return withAppearance(result, JSON.parse(result.signedSource ?? content) as unknown)
}

async function parseReplayTrackImport(content: string): Promise<TrackImportResult> {
  const result = await parseSharedTrackImport(content)
  return result.ok && result.track.drift
    ? { ok: false, message: 'Race replays require a Race course.' } : result
}

export {
  decodeAuthoredExport as decodeTrackExport,
  parseAuthoredImport as parseSharedTrackImport,
  decodeTrackExport as decodeReplayTrackExport,
  parseReplayTrackImport,
}
