import { decodeUsedSetup } from '../../../../src/domain/race/tuningAnalytics.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { isDifficultyId, isGhostOrigin } from '../../../../src/domain/race/ghostRaceConditions.js'
import { isDriverXpCourseLengthEligible } from '../../../../src/domain/progression/driverXp.js'
import { MAX_TRACK_CHARS } from '../tracks/trackBackup.js'
import { HttpError } from '../http/http.js'
import { validateCareerTrack } from '../tracks/publicationValidation.js'
import type { DriverFinish, DriverRaceSetup } from './driverProgress.js'

function positiveTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function ghostEvidence(body: Record<string, unknown>, mode: DriverRaceSetup['mode'], personalGhost: boolean) {
  const { ghostOrigin, ghostTime, personalGhostTime } = body
  if (ghostOrigin !== undefined && (!isGhostOrigin(ghostOrigin) || mode !== 'ghost' || (ghostOrigin === 'personal') !== personalGhost))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career ghost origin.')
  if (ghostTime !== undefined && (mode !== 'ghost' || !positiveTime(ghostTime)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career ghost time.')
  if (personalGhostTime !== undefined && (ghostOrigin !== 'creator' || !positiveTime(ghostTime) || !positiveTime(personalGhostTime)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career personal ghost target.')
  return { ...(personalGhostTime !== undefined ? { personalGhostTime } : {}),
    ...(ghostOrigin !== undefined ? { ghostOrigin } : {}), ...(ghostTime !== undefined ? { ghostTime } : {}) }
}

export async function decodeCareerStart(body: Record<string, unknown>): Promise<DriverRaceSetup> {
  const { content, car, difficulty, mode, personalGhost, laps } = body
  if (typeof content !== 'string' || content.length > MAX_TRACK_CHARS ||
      !isCarId(car) || !isDifficultyId(difficulty) ||
      (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') ||
      typeof personalGhost !== 'boolean' || (personalGhost && mode !== 'ghost') ||
      typeof laps !== 'number' || !Number.isInteger(laps) || laps < 1 || laps > 20)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race setup.')
  const evidence = ghostEvidence(body, mode, personalGhost)
  const validated = await validateCareerTrack(content)
  if (!validated.valid) throw new HttpError(HTTP_STATUS.badRequest, validated.reason)
  if (!isDriverXpCourseLengthEligible(validated.length)) throw new HttpError(HTTP_STATUS.badRequest, 'Career requires a course at least 3,000 units long.')
  if (validated.routeKind === 'point-to-point' && laps !== 1) throw new HttpError(HTTP_STATUS.badRequest, 'Stage requires one run.')
  // Deliberately generous maximum average speed accommodates tuned cars and descents.
  const minimumElapsedMs = Math.max(10_000, Math.floor(validated.length * laps / 500 * 1000))
  return { course: validated.course, masteryEligible: true, ...careerTuning(body.tuningUsed),
    car, difficulty, mode, personalGhost, minimumElapsedMs, ...evidence }
}

function careerTuning(value: unknown) {
  const observed = decodeUsedSetup({ mode: 'race', tuning: value })
  return observed?.mode === 'race' ? { tuningUsed: observed.tuning } : {}
}

export function raceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race identifier.')
  return value
}

export function decodeCareerFinish(body: Record<string, unknown>): { id: string; finish: DriverFinish } {
  const { elapsedMs, competitiveWin, recoveryFree, ghostBeaten } = body
  if (typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || typeof competitiveWin !== 'boolean' ||
      typeof recoveryFree !== 'boolean' || typeof ghostBeaten !== 'boolean') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race result.')
  const { playerTime } = body
  if (playerTime !== undefined && (!positiveTime(playerTime) || Math.ceil(playerTime * 1000) !== elapsedMs))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career player time.')
  return { id: raceId(body.raceId), finish: { elapsedMs, competitiveWin, recoveryFree, ghostBeaten,
    ...(playerTime !== undefined ? { playerTime } : {}) } }
}

