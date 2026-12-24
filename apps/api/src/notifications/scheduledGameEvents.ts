import {
  PUSH_NOTIFICATION_ENDING_LEAD_MS, PUSH_NOTIFICATION_START_WINDOW_MS, type PushNotificationEventType,
} from '../../../../src/domain/notifications/pushNotificationContract.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { cupDisplayTitle, type CupEffectiveWindow, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'

export interface ScheduledGameEvent {
  id: string
  type: PushNotificationEventType
  occurredAt: number
  variables: Record<string, string>
}

function variables(name: string, window: CupEffectiveWindow): Record<string, string> {
  return { name, startsAt: new Date(window.startsAt).toISOString(), endsAt: new Date(window.endsAt).toISOString() }
}

function isActive(window: CupEffectiveWindow, now: number): boolean {
  return now >= window.startsAt && now < window.endsAt
}

function recentlyStarted(window: CupEffectiveWindow, now: number): boolean {
  return isActive(window, now) && now - window.startsAt < PUSH_NOTIFICATION_START_WINDOW_MS
}

/** A competition's identity survives a display-title edit, reschedule or revision.
 * Repeated schedule observations must always produce the same event ID. */
export function eventsFromCup(configuration: WeeklyCupConfiguration, now: number): ScheduledGameEvent[] {
  const window = configuration.effectiveWindow ?? configuration.snapshot
  if (!isActive(window, now)) return []
  const name = cupDisplayTitle(configuration)
  const id = `cup:${configuration.snapshot.week}`
  const details = variables(name, window)
  if (recentlyStarted(window, now)) {
    return [{ id: `${id}:started`, type: 'cup.started', occurredAt: window.startsAt, variables: details }]
  }
  const reminderAt = Math.max(window.startsAt + PUSH_NOTIFICATION_START_WINDOW_MS, window.endsAt - PUSH_NOTIFICATION_ENDING_LEAD_MS)
  if (now >= reminderAt)
    return [{ id: `${id}:ending`, type: 'cup.ending', occurredAt: reminderAt, variables: details }]
  return []
}

export function eventsFromSeason(season: SeasonDefinition | undefined, now: number): ScheduledGameEvent[] {
  if (!season || !recentlyStarted(season, now)) return []
  return [{ id: `season:${season.id}:started`, type: 'season.started',
    occurredAt: season.startsAt, variables: variables(season.title, season) }]
}
