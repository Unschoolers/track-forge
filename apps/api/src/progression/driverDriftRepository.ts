import { recordTuningUsage } from '../../../../src/domain/race/tuningAnalytics.js'
import { randomUUID } from 'node:crypto'
import { driftMasteryStars } from '../../../../src/domain/progression/driftMastery.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { verifyDriverDriftFinish, verifyDriverDriftLayout, type VerifiedDriftFinish } from '../marketplace/driftPublicationWorker.js'
import {
  driftSetupFingerprint, type DriverDriftFinish, type DriverDriftResult, type DriverDriftStart, type DriverDriftTicket,
} from './driverDriftCommands.js'
import { DRIVER_SESSION_MS, emptyDriverProgress, MAX_RECENT_RECEIPTS } from './driverProgress.js'
import { awardSoloDrift } from './driftMasteryAward.js'
import { recordVerifiedActivity, type PlayerProgress } from './progress.js'
import { creditQuestDay, verifiedQuestSeason } from './featuredQuestProgress.js'
import { changeProgress, readProgress } from './repository.js'

export async function authorizeDriverDrift(config: ApiConfig, owner: string, start: DriverDriftStart, now: number) {
  const course = await verifyDriverDriftLayout(start.layout)
  if (!course) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift course.')
  const raceId = randomUUID()
  const active: DriverDriftTicket = { raceId, course, setup: driftSetupFingerprint(start), issuedAt: now, expiresAt: now + DRIVER_SESSION_MS }
  await changeProgress(config, owner, current => ({
    ...current, soloDrift: { active, receipts: current.soloDrift?.receipts ?? [] },
  }), undefined, now)
  return { raceId }
}

function committedResult(current: PlayerProgress | null, finish: DriverDriftFinish): DriverDriftResult | undefined {
  const receipt = current?.soloDrift?.receipts.find(row => row.result.raceId === finish.raceId)
  if (receipt && receipt.fingerprint !== finish.fingerprint)
    throw new HttpError(HTTP_STATUS.conflict, 'Verified Drift finish facts changed.')
  return receipt?.result
}

function requireTicket(current: PlayerProgress | null, finish: DriverDriftFinish, now: number): DriverDriftTicket {
  const ticket = current?.soloDrift?.active
  if (!ticket || ticket.raceId !== finish.raceId || ticket.setup !== finish.setup)
    throw new HttpError(HTTP_STATUS.conflict, 'No matching Drift run authorization.')
  if (now < ticket.issuedAt || now >= ticket.expiresAt)
    throw new HttpError(HTTP_STATUS.conflict, 'Drift run authorization expired.')
  return ticket
}

function applyFinish(current: PlayerProgress, finish: DriverDriftFinish, verified: VerifiedDriftFinish, now: number): PlayerProgress {
  const { raceId, proof: { car }, fingerprint } = finish
  const { course, score } = verified
  const previous = current.driverProgress ?? emptyDriverProgress()
  const awarded = awardSoloDrift(current, course, car, score, verified.objectives)
  const driverProgress = awarded.driverProgress ?? previous
  const mastery = driverProgress.driftMastery?.[course]
  const stars = driftMasteryStars(mastery)
  const result = { raceId, course, car, score, stars, ...(mastery ? { mastery } : {}),
    newStars: stars - driftMasteryStars(previous.driftMastery?.[course]), xp: driverProgress.totalXp - previous.totalXp }
  const receipts = [{ fingerprint, result }, ...(current.soloDrift?.receipts ?? [])].slice(0, MAX_RECENT_RECEIPTS)
  const earned = soloQuestProgress(current, awarded, finish, verified, now)
  return { ...earned, soloDrift: { receipts }, tuningUsage: recordTuningUsage(current.tuningUsage,
    { mode: 'drift', car, tuning: finish.proof.build, at: now }) }
}

function soloQuestProgress(current: PlayerProgress, awarded: PlayerProgress, finish: DriverDriftFinish,
  verified: VerifiedDriftFinish, now: number): PlayerProgress {
  if (!verified.score) return awarded
  const { raceId, proof: { car } } = finish
  const best = current.driverProgress?.driftMastery?.[verified.course]?.soloBests?.[car] ?? 0
  const improved = best > 0 && verified.score > best
  const credited = recordVerifiedActivity(awarded, now, `solo-drift-finish:${raceId}`,
    { kind: 'race', activities: improved ? ['finish', 'ghost'] : ['finish'] })
  return recordVerifiedActivity(credited, now, `solo-drift:${raceId}`,
    { kind: 'drift', evidence: verified.objectives, car, improved })
}

export async function recordDriverDriftFinish(config: ApiConfig, owner: string, finish: DriverDriftFinish, now: number): Promise<DriverDriftResult> {
  const current = await readProgress(config, owner)
  const completed = committedResult(current, finish)
  if (completed) return completed
  const ticket = requireTicket(current, finish, now)
  const verified = await verifyDriverDriftFinish({ layout: finish.layout, proof: finish.proof })
  if (!verified || verified.course !== ticket.course || verified.elapsedMs > now - ticket.issuedAt)
    throw new HttpError(HTTP_STATUS.badRequest, 'Drift controls do not verify a finish in the authorized time.')
  const season = verified.score ? await verifiedQuestSeason(config, owner, now) : undefined
  const committed = await changeProgress(config, owner, player => {
    if (committedResult(player, finish)) return player
    requireTicket(player, finish, now)
    return creditQuestDay(player, applyFinish(player, finish, verified, now), now, season)
  }, undefined, now)
  const result = committedResult(committed, finish)
  if (!result) throw new Error('Drift receipt not stored.')
  return result
}
