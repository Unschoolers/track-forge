import type { Preferences } from '@/application/ports/storage'
import { prepareEditorTestDrive } from '@/application/race/editorTestDrive'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { playgroundGates } from './sections'
import type { Track } from '@/domain/model'
import { MINIMUM_EDITOR_SPRINT_LENGTH } from '@/domain/track/trackValidation'
import { PLAYGROUND_TIME_LIMIT, totalFuse, type PlaygroundLevel, type PlaygroundRules } from '@/domain/playground/model'
import { isPlaygroundRules, objectivePoints } from '@/domain/playground/levels'

type PreparedDrive = ReturnType<typeof prepareEditorTestDrive>
const INVALID_RULES = 'Check the game settings before playing.'
const INVALID_TIME_BOMB = 'Add a usable authored checkpoint to the Time Bomb course.'
const WET_OBJECTIVE = 'Move the coins or landing target onto dry terrain.'
const MISSING_JUMP_LIP = 'Add a valid jump ramp before placing the landing target.'

/** Provide a transient spawn course for blank Coin Rush drafts without changing their saved track. */
export function playableCourse(track: Track, kind: PlaygroundRules['kind']): Track {
  if (kind !== 'coin-rush' || track.points.length > 0) return track
  return {
    ...track, routeKind: 'point-to-point', start: { ratio: 0, reversed: false },
    points: [{ x: 0, y: 0, surface: 'street' }, { x: MINIMUM_EDITOR_SPRINT_LENGTH, y: 0, surface: 'street' }],
    recoveryCheckpoints: [], autoCheckpoints: false,
  }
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

function invalidObjectives(rules: PlaygroundRules): string {
  if (rules?.kind === 'coin-rush' && rules.coins?.length === 0) return 'Place your first coin in Props.'
  if (rules?.kind === 'precision-jump' && rules.unplaced) return 'Place a landing target in Props.'
  return INVALID_RULES
}

/** Compile an isolated level using the same safe sprint preparation as editor test drive. */
export function preparePlayground(
  level: PlaygroundLevel,
  preferences: Pick<Preferences, 'car' | 'difficulty' | 'playerBuilds'>,
  geometry: TrackGeometryService,
): PreparedDrive {
  if (!isPlaygroundRules(level.rules)) return { error: invalidObjectives(level.rules) }
  const course = { ...level, track: playableCourse(level.track, level.rules.kind) }
  const prepared = prepareEditorTestDrive(course.track, preferences, geometry)
  if ('error' in prepared) return prepared
  const fuseError = checkFuse(course, prepared.track, geometry)
  if (fuseError) return { error: fuseError }
  if (!hasJumpLip({ ...course, track: prepared.track }, geometry)) return { error: MISSING_JUMP_LIP }
  if (!objectivesOnDryTerrain(course, geometry)) return { error: WET_OBJECTIVE }
  return { track: prepared.track, setup: prepared.setup }
}
