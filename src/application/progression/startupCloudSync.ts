import type { CloudSyncProgress } from './cloudProgress'

export const STARTUP_CLOUD_BUDGET_MS = 5000

/** Cloud availability must never gate the local game's readiness. */
export async function runStartupCloudSync(
  sync: (signal: AbortSignal, report: CloudSyncProgress) => Promise<void>,
  report: CloudSyncProgress,
  budget = STARTUP_CLOUD_BUDGET_MS,
): Promise<'complete' | 'deferred'> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'deferred'>(resolve => {
    timer = setTimeout(() => {
      controller.abort(new Error('Startup account connection exceeded its time budget. Synchronization will retry after entering the game.'))
      resolve('deferred')
    }, budget)
  })
  try {
    const work = Promise.resolve().then(() => sync(controller.signal, (fraction, phase) => {
      if (!controller.signal.aborted) report(fraction, phase)
    })).then(() => 'complete' as const, (error: unknown) => {
      if (!controller.signal.aborted) console.warn('Startup cloud synchronization deferred:', error)
      return 'deferred' as const
    })
    return await Promise.race([work, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
