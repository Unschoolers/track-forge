import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import type { InvocationContext, Timer } from '@azure/functions'
import { getConfig } from '../infrastructure/config.js'
import { maintainVerifiedCupFallback } from './automaticVerifiedCup.js'
import { cupPublicationReleasePolicy, cupVerifiedReleasePolicy } from './cupPublicationRelease.js'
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

// Separate cadence keeps the legacy archive scan daily. Each idle check is one
// point read, including after an early advance to a non-midnight boundary.
export async function verifiedCupFallbackTimer(_timer: Timer, context: InvocationContext): Promise<void> {
  if (!cupVerifiedReleasePolicy()) return
  const week = await maintainVerifiedCupFallback(getConfig())
  if (week !== undefined) context.log('Scheduled default verified Weekly Cup', { week })
}

registerTimer('trackForgeVerifiedCupFallback', { schedule: '0 * * * * *', handler: verifiedCupFallbackTimer })
