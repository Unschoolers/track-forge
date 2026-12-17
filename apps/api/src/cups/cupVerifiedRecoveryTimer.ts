import type { InvocationContext, Timer } from '@azure/functions'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { getConfig } from '../infrastructure/config.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { maintainVerifiedCupRecovery } from './cupVerifiedRecoverySchedule.js'

export async function verifiedCupRecoveryTimer(_timer: Timer, context: InvocationContext): Promise<void> {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return
  await maintainVerifiedCupRecovery(getConfig(), (_week, error) =>
    logBackendException(context, 'Verified Cup recovery failed', error, 'trackForgeVerifiedCupRecovery'))
}

registerTimer('trackForgeVerifiedCupRecovery', { schedule: '0 */5 * * * *', handler: verifiedCupRecoveryTimer })
