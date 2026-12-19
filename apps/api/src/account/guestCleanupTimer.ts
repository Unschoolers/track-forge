import type { InvocationContext, Timer } from '@azure/functions'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { guestCleanupCursorStore, runGuestCleanupScanPage } from './guestCleanupCursor.js'
import { createGuestCleanupRepository } from './guestCleanupStore.js'
import { processGuestDeletionJob, readyGuestDeletions, retryGuestDeletion } from './guestDeletionWorker.js'

/** One bounded admission page and a bounded queue pass per invocation. */
export async function processGuestCleanup(_timer: Timer, context: InvocationContext): Promise<void> {
  const config = getConfig()
  try { await runGuestCleanupScanPage(createGuestCleanupRepository(config), guestCleanupCursorStore(config), Date.now()) }
  catch (error) { logBackendException(context, 'Track Forge guest cleanup scan failed', error) }
  for (const job of await readyGuestDeletions(config, Date.now())) {
    try { await processGuestDeletionJob(config, job, Date.now()) }
    catch (error) {
      logBackendException(context, 'Track Forge guest deletion processing failed', error)
      try { await retryGuestDeletion(config, job, Date.now()) }
      catch (retryError) { logBackendException(context, 'Track Forge guest deletion retry failed', retryError) }
    }
  }
}

registerTimer('trackForgeGuestCleanup', { schedule: '0 */5 * * * *', handler: processGuestCleanup })
