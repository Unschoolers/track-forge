import { HTTP_STATUS } from '../../http/httpStatus.js'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { planEarlyCupAdvance, type EarlyCupAdvance } from '../../../../../src/domain/race/cupEarlyAdvance.js'
import { isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { advanceVerifiedCup, commitCupAdvance, newCupLifecycle, reapUnstartedCupWriters, reserveCupAdvance } from '../../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { readCupLifecycle, commitCupLifecycleSnapshot } from '../../cups/cupLifecycleStore.js'
import { requireCupAdvanceRelease } from '../../cups/cupPublicationRelease.js'
import { freezeCupStandings } from '../../cups/cupFrozenStandings.js'
import { historicalCupManifest } from '../../cups/historicalCupManifest.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { digest, isDigest } from '../../tracks/trackBackup.js'
import { executePartitionedCupAdvance } from './adminPartitionedCupAdvance.js'
import { requireLegacyCupCompetition, usesCupPartition } from '../../cups/cupStorageLocation.js'
import { readCalendarAdjustments } from '../../cups/cupEffectiveSchedule.js'
import { HttpError } from '../../http/http.js'

function confirmation(body: Record<string, unknown>) {
  if (body.action !== 'advance' || body.confirmed !== true || !isWeeklyCupId(body.week) ||
      !isDigest(body.previousRevision) || !isDigest(body.nextRevision)) throw new HttpError(HTTP_STATUS.badRequest, 'Confirm both exact Cup revisions.')
  const { week, previousRevision, nextRevision } = body
  return { week, previousRevision, nextRevision, token: digest(JSON.stringify([week, previousRevision, nextRevision])).slice(0, 32) }
}
async function confirmedSelections(config: ApiConfig, expected: ReturnType<typeof confirmation>) {
  const { week } = expected
  const [current, next] = await Promise.all([readCupManifest(config, week, 'current'), readCupManifest(config, week + 7, 'current')])
  const legacy = current ? undefined : historicalCupManifest(week)
  const previous = current ?? legacy
  if (!previous || current?.admission === 'closed' || next?.admission !== 'open' ||
      previous.revision !== expected.previousRevision || next.revision !== expected.nextRevision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup selection changed. Review the current and next Cup again.')
  return { previous, next, legacy }
}
function ensureEarlyWindow(week: number, now: number): void {
  if (week !== weeklyCupId(now) || now >= weeklyCup(week).endsAt - 300000)
    throw new HttpError(HTTP_STATUS.conflict, 'Too close to the scheduled rollover, or the Cup has changed.')
}

/** Single atomic commit, no lock held by the advance itself. Every active score,
 * account erasure and current/successor schedule writer changes the gate ETag.
 * Any intervening reservation invalidates the snapshot and requires a new review. */
export async function executeEarlyCupAdvance(config: ApiConfig, body: Record<string, unknown>, clock = Date.now): Promise<EarlyCupAdvance> {
  const expected = confirmation(body)
  const { week, token } = expected
  if (usesCupPartition(week)) return executePartitionedCupAdvance(config, expected, body, clock)
  requireLegacyCupCompetition(week + 7)
  const observed = await readCupLifecycle(config, week, 'current')
  if (observed?.state.committed?.token === token) return observed.state.committed.plan
  requireCupAdvanceRelease(body)
  if ((await readCalendarAdjustments(config)).length) throw new HttpError(HTTP_STATUS.conflict, 'Use Edit end date on the adjusted calendar.')
  ensureEarlyWindow(week, clock())
  const { previous, next, legacy } = await confirmedSelections(config, expected)
  if (isVerifiedCup(previous.snapshot)) {
    const cutoff = clock()
    ensureEarlyWindow(week, cutoff)
    const plan = planEarlyCupAdvance(previous, next, cutoff)
    const initial = observed?.state ?? newCupLifecycle(week)
    const committed = plan && advanceVerifiedCup(reapUnstartedCupWriters(initial, cutoff), token, plan)
    if (!committed) throw new HttpError(HTTP_STATUS.conflict, 'Cup schedule writes are in progress or the selection changed.')
    await commitCupLifecycleSnapshot(config, observed, committed)
    return readCommittedPlan(config, week, token)
  }
  const initial = observed?.state ?? newCupLifecycle(week)
  const reserved = reserveCupAdvance(reapUnstartedCupWriters(initial, clock()), token)
  if (!reserved) throw new HttpError(HTTP_STATUS.conflict, 'Cup writes are in progress or the Cup already advanced.')
  const times = await freezeCupStandings(config, week, previous.snapshot.car)
  const cutoff = clock()
  ensureEarlyWindow(week, cutoff)
  const plan = planEarlyCupAdvance(previous, next, cutoff)
  if (!plan) throw new HttpError(HTTP_STATUS.conflict, 'Cup schedule cannot be advanced.')
  const committed = commitCupAdvance(reserved, token, plan, times)
  if (!committed) throw new Error('Invalid Cup advance plan.')
  await commitCupLifecycleSnapshot(config, observed, committed, legacy)
  return readCommittedPlan(config, week, token)
}

async function readCommittedPlan(config: ApiConfig, week: number, token: string): Promise<EarlyCupAdvance> {
  const stored = (await readCupLifecycle(config, week, 'current'))?.state.committed
  if (stored?.token !== token) throw new Error('Cup closure could not be verified.')
  return stored.plan
}
