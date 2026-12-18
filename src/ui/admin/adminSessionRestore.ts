import { AdminDeviceStorageError, AdminSessionError, type AdminSessionClient } from './adminSessionClient'

interface RestoreView {
  status: HTMLElement
  googleSlot: HTMLElement
  authRetry: HTMLButtonElement
}

/** Present the restore outcome without discarding a remembered device on transport failure. */
export async function restoreRememberedAdminSession(session: Pick<AdminSessionClient, 'restore'>, view: RestoreView,
  startDashboard: () => Promise<void>, invalidateSession: (message: string) => Promise<void>): Promise<void> {
  try {
    if (await session.restore()) { await startDashboard(); return }
    view.status.textContent = 'Sign in with the owner account.'
    view.googleSlot.hidden = false
  } catch (error) {
    if (error instanceof AdminSessionError && (error.status === 401 || error.status === 403)) {
      await invalidateSession('Session expired. Sign in again.')
    } else {
      view.status.textContent = error instanceof AdminDeviceStorageError
        ? 'Browser storage is unavailable. You can sign in for this visit only.'
        : `Could not restore your session. Retry or sign in again. ${error instanceof Error ? error.message : 'Unknown error.'}`
      view.authRetry.hidden = false
      view.googleSlot.hidden = false
    }
  }
}
