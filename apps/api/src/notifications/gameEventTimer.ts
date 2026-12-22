import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { activeCupWeek, withEffectiveCupWindow } from '../cups/cupEffectiveSchedule.js'
import { resolveCupConfiguration } from '../cups/weeklyCupResolution.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { publishNotificationEvent } from './notificationEvents.js'
import { eventsFromCup, eventsFromSeason } from './scheduledGameEvents.js'

async function observeCup(config: ApiConfig, now: number): Promise<void> {
  const week = await activeCupWeek(config, now)
  if (!isWeeklyCupId(week)) return
  const selection = await resolveCupConfiguration(config, week)
  const current = await withEffectiveCupWindow(config, selection)
  for (const event of eventsFromCup(current, now)) await publishNotificationEvent(config, event)
}

async function observeSeason(config: ApiConfig, now: number): Promise<void> {
  // Winter Legends is the immutable bundled first season. Later seasons come
  // from the published registry; drafts and owner rehearsals never qualify.
  const season = now < winterSeason.endsAt ? winterSeason : await seasonAt(config, now)
  for (const event of eventsFromSeason(season, now)) await publishNotificationEvent(config, event)
}

export async function observeGameSchedule(config: ApiConfig, now: number): Promise<void> {
  const results = await Promise.allSettled([observeCup(config, now), observeSeason(config, now)])
  const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
  if (failures.length) throw new AggregateError(failures, 'Game event observation failed.')
}

// Observe effective calendar state rather than sending inside publication or
// race requests. The durable event store deduplicates retries and timer overlap.
registerTimer('trackForgeGameNotificationEvents', {
  schedule: '0 */5 * * * *',
  handler: async () => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return
    await observeGameSchedule(getConfig(), Date.now())
  },
})
