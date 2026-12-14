import { app, type InvocationContext, type Timer } from '@azure/functions'
import { getConfig } from './config.js'
import { cupPublicationReleasePolicy } from './cupPublicationRelease.js'
import { maintainAutomaticCups } from './automaticCupSchedule.js'

export async function automaticCupScheduleTimer(_timer: Timer, context: InvocationContext): Promise<void> {
  if (!cupPublicationReleasePolicy()) return
  const ensured = await maintainAutomaticCups(getConfig())
  if (ensured) context.log('Automatic Cup schedule checked', { futureWeeks: ensured })
}

// Retry every six hours; two future weeks are materialized in advance.
app.timer('trackForgeAutomaticCupSchedule', { schedule: '0 0 */6 * * *', handler: automaticCupScheduleTimer })
