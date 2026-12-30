import type { Preferences } from '@/application/ports/storage'
import { prepareEditorTestDrive } from '@/application/race/editorTestDrive'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { orderedTimingGates } from '@/domain/race/raceFactory'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Track } from '@/domain/model'
import { PLAYGROUND_TIME_LIMIT, totalFuse, type PlaygroundLevel } from '@/domain/playground/model'
import { isPlaygroundRules, objectivePoints } from '@/domain/playground/levels'

type PreparedDrive = ReturnType<typeof prepareEditorTestDrive>
const INVALID_RULES = 'Fix the Playground objective settings before driving.'
const INVALID_TIME_BOMB = 'Add a usable authored checkpoint to the Time Bomb course.'
const WET_OBJECTIVE = 'Move each Playground objective onto dry terrain.'
const MISSING_JUMP_LIP = 'Add a valid jump ramp before placing the landing target.'

export function playgroundGates(track: Track, { path, start }: TrackGeometry) {
  const gates = resolveRecoveryCheckpoints(path, track.recoveryCheckpoints)
  return orderedTimingGates(gates, start.pathIndex, path.points.length, !path.closed, start.reversed)
}

function checkFuse(level: PlaygroundLevel, prepared: Track, geometry: TrackGeometryService) {
  const { rules, track } = level
  if (rules.kind !== 'time-bomb') return
  if (prepared.recoveryCheckpoints !== track.recoveryCheckpoints) return INVALID_TIME_BOMB
  const count = playgroundGates(track, geometry.get(track)).length
  if (!count) return INVALID_TIME_BOMB
  if (!rules.gateSeconds) return
  if (rules.gateSeconds.length !== count) return 'Check the section times after changing checkpoints.'
  if (totalFuse(rules, count) > PLAYGROUND_TIME_LIMIT.max) return 'Reduce the total time to 300 seconds or less.'
}

function objectivesOnDryTerrain(level: PlaygroundLevel, geometry: TrackGeometryService): boolean {
  const terrain = geometry.get(level.track).path.terrainSurface
  return objectivePoints(level.rules).every(position => terrain.materialAt(position) !== 'water')
}

function hasJumpLip(level: PlaygroundLevel, geometry: TrackGeometryService): boolean {
  return level.rules.kind !== 'precision-jump' || geometry.get(level.track).path.roadSurface.jumpLips.length > 0
}

/** Compile an isolated level using the same safe sprint preparation as editor test drive. */
export function preparePlayground(
  level: PlaygroundLevel,
  preferences: Pick<Preferences, 'car' | 'difficulty' | 'playerBuilds'>,
  geometry: TrackGeometryService,
): PreparedDrive {
  if (level.rules?.kind === 'coin-rush' && level.rules.coins?.length === 0) return { error: 'Tap the map to place your first coin.' }
  if (!isPlaygroundRules(level.rules)) return { error: INVALID_RULES }
  const prepared = prepareEditorTestDrive(level.track, preferences, geometry)
  if ('error' in prepared) return prepared
  const fuseError = checkFuse(level, prepared.track, geometry)
  if (fuseError) return { error: fuseError }
  if (!hasJumpLip({ ...level, track: prepared.track }, geometry)) return { error: MISSING_JUMP_LIP }
  if (!objectivesOnDryTerrain(level, geometry)) return { error: WET_OBJECTIVE }
  return { track: prepared.track, setup: prepared.setup }
}
