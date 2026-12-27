import { TUNED_CUP_SCORING, VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { PARTITION_PUBLICATION_BUFFER_MS, requireUnselectedSuccessorWindow } from './cupPartitionCalendar.js'
import { prepareDefaultCupSelection } from './cupPartitionSchedule.js'
import { cupTunedReleasePolicy, cupVerifiedReleasePolicy } from './cupPublicationRelease.js'
import { readCupScheduleTail, withCupScheduleLock } from './cupScheduleLock.js'
import { checkDedicatedCupStorage } from './cupStorageReadiness.js'

const DAYS_PER_WEEK = 7

/** The first selection is owner-controlled. After that, only the immediate
 * successor of the committed schedule can be filled, once owner editing ends. */
export async function maintainVerifiedCupFallback(config: ApiConfig, clock = Date.now): Promise<number | undefined> {
  if (!cupVerifiedReleasePolicy()) return
  const tail = await readCupScheduleTail(config)
  if (!tail || clock() + PARTITION_PUBLICATION_BUFFER_MS < tail.endsAt) return
  const week = tail.week + DAYS_PER_WEEK
  if (!await checkDedicatedCupStorage(config)) throw new Error('Invalid dedicated Cup storage for automatic scheduling.')
  const tuned = Boolean(cupTunedReleasePolicy())
  const select = await prepareDefaultCupSelection(config, week, tuned ? TUNED_CUP_SCORING : VERIFIED_CUP_SCORING)
  return withCupScheduleLock(config, { action: 'fallback', week }, async (beforeWrite, guard) => {
    // An owner publication or a calendar shift may have won during course preparation.
    if (guard.tail?.week !== tail.week || guard.tail.endsAt !== tail.endsAt) return
    const window = await requireUnselectedSuccessorWindow(config, week)
    if (window.startsAt !== tail.endsAt) throw new Error('Automatic Cup does not follow the committed schedule.')
    if (!cupVerifiedReleasePolicy() || tuned !== Boolean(cupTunedReleasePolicy()))
      throw new Error('Verified Cup release policy changed during scheduling.')
    await select(window, clock(), beforeWrite)
    guard.setTail({ week, endsAt: window.endsAt })
    return week
  })
}
