import { HTTP_STATUS } from '../../http/httpStatus.js'
import { isWeeklyCupId, weeklyCup, weeklyCupId, SOLO_CUP_DIFFICULTY } from '../../../../../src/domain/race/cupLeaderboard.js'
import { planEarlyCupAdvance, type EarlyCupAdvance } from '../../../../../src/domain/race/cupEarlyAdvance.js'
import { commitCupAdvance, newCupLifecycle, reapUnstartedCupWriters, reserveCupAdvance, validFrozenCupTimes, MAX_FROZEN_CUP_TIMES } from '../../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { readCupLifecycle, commitCupLifecycleSnapshot } from '../../cups/cupLifecycleStore.js'
import { requireCupAdvanceRelease } from '../../cups/cupPublicationRelease.js'
import { weeklyBoardPartition, WITHDRAWN_CUP_RANK } from '../../cups/cupPodium.js'
import { historicalCupManifest } from '../../cups/historicalCupManifest.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { digest, isDigest } from '../../tracks/trackBackup.js'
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
  const [current, next] = await Promise.all([readCupManifest(config, week, 'Strong'), readCupManifest(config, week + 7, 'Strong')])
  const legacy = current ? undefined : historicalCupManifest(week)
  const previous = current ?? legacy
  if (!previous || current?.admission === 'closed' || next?.admission !== 'open' ||
      previous.revision !== expected.previousRevision || next.revision !== expected.nextRevision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup selection changed. Review the current and next Cup again.')
  return { previous, next, legacy }
}
async function freezeStandings(config: ApiConfig, week: number, car: string): Promise<readonly number[]> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'records').items.query<number>({
    query: `SELECT TOP ${MAX_FROZEN_CUP_TIMES + 1} VALUE c.timeMs FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car ORDER BY c.timeMs ASC`,
    parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK }, { name: '@car', value: car }],
  }, { partitionKey: weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY), consistencyLevel: 'Strong' }).fetchAll())
  if (!validFrozenCupTimes(result.resources)) throw new HttpError(HTTP_STATUS.conflict, 'Standings exceed the supported closure limit or contain invalid times.')
  return result.resources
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
  const observed = await readCupLifecycle(config, week, 'Strong')
  if (observed?.state.committed?.token === token) return observed.state.committed.plan
  requireCupAdvanceRelease(body)
  if ((await readCalendarAdjustments(config)).length) throw new HttpError(HTTP_STATUS.conflict, 'Use Edit end date on the adjusted calendar.')
  ensureEarlyWindow(week, clock())
  const initial = observed?.state ?? newCupLifecycle(week)
  const reserved = reserveCupAdvance(reapUnstartedCupWriters(initial, clock()), token)
  if (!reserved) throw new HttpError(HTTP_STATUS.conflict, 'Cup writes are in progress or the Cup already advanced.')
  const { previous, next, legacy } = await confirmedSelections(config, expected)
  const times = await freezeStandings(config, week, previous.snapshot.car)
  const cutoff = clock()
  ensureEarlyWindow(week, cutoff)
  const plan = planEarlyCupAdvance(previous, next, cutoff)
  if (!plan) throw new HttpError(HTTP_STATUS.conflict, 'Cup schedule cannot be advanced.')
  const committed = commitCupAdvance(reserved, token, plan, times)
  if (!committed) throw new Error('Invalid Cup advance plan.')
  await commitCupLifecycleSnapshot(config, observed, committed, legacy)
  const stored = (await readCupLifecycle(config, week, 'Strong'))?.state.committed
  if (stored?.token !== token) throw new Error('Cup closure could not be verified.')
  return stored.plan
}
