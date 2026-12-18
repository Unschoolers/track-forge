import type { Container } from '@azure/cosmos'
import { activityChange, emptyActivityDaily } from './activityDaily.js'
import { projectDaily, readDaily } from './dailyFeed.js'

export const ACTIVITY_PARTITION = 'activity-daily-v2'

export function projectActivity(players: Container, store: Container) {
  return projectDaily(players, store, { partition: ACTIVITY_PARTITION, name: 'ActivityDaily',
    empty: emptyActivityDaily, change: activityChange })
}

export function readActivityDay(store: Container, date: string) {
  return readDaily(store, ACTIVITY_PARTITION, date, emptyActivityDaily)
}
