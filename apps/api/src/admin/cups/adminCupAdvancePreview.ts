import { isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { weeklyCup, weeklyCupId, isWeeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { reapUnstartedCupWriters } from '../../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../../src/domain/race/cupEarlyAdvance.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { HttpError } from '../../http/http.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { cupAdvanceReleasePolicy } from '../../cups/cupPublicationRelease.js'
import { readCalendarAdjustments, activeCupWeek } from '../../cups/cupEffectiveSchedule.js'
import { previewPartitionedCupAdvance } from './adminPartitionedCupAdvance.js'
import { requireLegacyCupCompetition, usesCupPartition } from '../../cups/cupStorageLocation.js'
import { FIRST_PARTITIONED_CUP_START } from '../../cups/cupPartitionCalendar.js'
import { readCupLifecycle } from '../../cups/cupLifecycleStore.js'

async function unadjustedAdvanceWeek(config: ApiConfig, now: number): Promise<number> {
  if ((await readCalendarAdjustments(config)).length) throw new HttpError(HTTP_STATUS.conflict, 'Use Edit end date on the adjusted calendar.')
  const week = weeklyCupId(now)
  if (!isWeeklyCupId(week)) throw new HttpError(HTTP_STATUS.conflict, 'No active Weekly Cup.')
  return week
}

/** Read-only planning against the authoritative selected manifests.
 * Never creates a Cup or settles any rewards. A later commit must re-read and
 * fence both selections; this preview is not permission to change the schedule. */
export async function previewEarlyCupAdvance(config: ApiConfig, now: number) {
  if (now >= FIRST_PARTITIONED_CUP_START) {
    const current = await activeCupWeek(config, now)
    if (usesCupPartition(current)) return previewPartitionedCupAdvance(config, current, now)
  }
  return previewLegacyCupAdvance(config, now)
}

async function previewLegacyCupAdvance(config: ApiConfig, now: number) {
  const week = await unadjustedAdvanceWeek(config, now)
  requireLegacyCupCompetition(week + 7)
  const lifecycle = await readCupLifecycle(config, week)
  if (lifecycle?.state.committed || lifecycle?.state.advanceToken) throw new HttpError(HTTP_STATUS.conflict, 'This Cup has already advanced or an advance is in progress.')
  const [current, next] = await Promise.all([readCupManifest(config, week), readCupManifest(config, week + 7)])
  if (current?.admission === 'closed') throw new HttpError(HTTP_STATUS.conflict, 'The current Cup is already closed.')
  if (next?.admission !== 'open') throw new HttpError(HTTP_STATUS.conflict, 'Publish the next Cup before advancing.')
  const snapshot = current?.snapshot ?? weeklyCup(week)
  const previous = { snapshot, revision: current?.revision ?? cupSnapshotRevision(snapshot) }
  const plan = planEarlyCupAdvance(previous, next, now)
  if (!plan) throw new HttpError(HTTP_STATUS.conflict, 'The next Cup cannot be advanced at this time.')
  const writers = lifecycle ? reapUnstartedCupWriters(lifecycle.state, now).writers : []
  const canAdvance = isVerifiedCup(snapshot) ? writers.every(writer => writer.week === week && writer.proof &&
    writer.proof.revision === previous.revision && writer.proof.receivedAt < plan.previous.endsAt) : writers.length === 0
  return { plan, previousTitle: current?.displayTitle ?? snapshot.title, nextTitle: next.displayTitle ?? next.snapshot.title,
    previousCar: snapshot.car, nextCar: next.snapshot.car, rewards: 'normal-podium' as const,
    releasePolicy: cupAdvanceReleasePolicy(), ready: canAdvance && now < snapshot.endsAt - 300000 }
}
