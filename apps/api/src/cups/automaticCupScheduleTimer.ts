import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { type InvocationContext, type Timer } from '@azure/functions'
import { getConfig } from '../infrastructure/config.js'
import { cupPublicationReleasePolicy } from './cupPublicationRelease.js'
import { maintainAutomaticCups } from './automaticCupSchedule.js'
import { archiveLegacyCupClosure } from './legacyCupClosure.js'

export async function automaticCupScheduleTimer(_timer: Timer, context: InvocationContext): Promise<void> {
  if (!cupPublicationReleasePolicy()) return
  const config = getConfig()
  await archiveLegacyCupClosure(config, Date.now())
  const ensured = await maintainAutomaticCups(config)
  if (ensured) context.log('Automatic Cup schedule checked', { futureWeeks: ensured })
}

// Check daily at midnight UTC; two future weeks are materialized in advance.
registerTimer('trackForgeAutomaticCupSchedule', { schedule: '0 0 0 * * *', handler: automaticCupScheduleTimer })
