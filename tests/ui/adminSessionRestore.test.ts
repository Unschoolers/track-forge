// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { AdminDeviceStorageError, AdminSessionError } from '@/ui/admin/adminSessionClient'
import { restoreRememberedAdminSession } from '@/ui/admin/adminSessionRestore'

function fixture() {
  const view = {
    status: document.createElement('p'),
    googleSlot: document.createElement('div'),
    authRetry: document.createElement('button'),
  }
  view.googleSlot.hidden = true
  view.authRetry.hidden = true
  const session = { restore: vi.fn<() => Promise<boolean>>() }
  const start = vi.fn(async () => undefined)
  const invalidate = vi.fn(async (_message: string) => undefined)
  const run = () => restoreRememberedAdminSession(session, view, start, invalidate)
  return { view, session, start, invalidate, run }
}

it.each([
  new TypeError('Failed to fetch'),
  new AdminSessionError(503, 'Admin session temporarily unavailable.'),
])('offers retry and fresh owner sign-in without invalidating the old device (%s)', async error => {
  const { view, session, start, invalidate, run } = fixture()
  session.restore.mockRejectedValueOnce(error)
  await run()
  expect(view.googleSlot.hidden).toBe(false)
  expect(view.authRetry.hidden).toBe(false)
  expect(view.status.textContent).toContain('Retry or sign in again.')
  expect(view.status.textContent).toContain(error.message)
  expect(invalidate).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})

it('keeps both recovery actions on browser storage failure', async () => {
  const { view, session, invalidate, run } = fixture()
  session.restore.mockRejectedValueOnce(new AdminDeviceStorageError(new Error('IndexedDB unavailable')))
  await run()
  expect(view.status.textContent).toContain('Browser storage is unavailable.')
  expect(view.googleSlot.hidden).toBe(false)
  expect(view.authRetry.hidden).toBe(false)
  expect(invalidate).not.toHaveBeenCalled()
})

it.each([401, 403])('delegates definitive session rejection (%s) to invalidation', async code => {
  const { session, invalidate, start, run } = fixture()
  session.restore.mockRejectedValueOnce(new AdminSessionError(code, 'Session denied.'))
  await run()
  expect(invalidate).toHaveBeenCalledExactlyOnceWith('Session expired. Sign in again.')
  expect(start).not.toHaveBeenCalled()
})

it('shows only the ordinary sign-in action when no remembered session is available', async () => {
  const { view, session, start, invalidate, run } = fixture()
  session.restore.mockResolvedValueOnce(false)
  await run()
  expect(view.googleSlot.hidden).toBe(false)
  expect(view.authRetry.hidden).toBe(true)
  expect(start).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
})

it('opens the dashboard only after confirmed restore', async () => {
  const { view, session, start, invalidate, run } = fixture()
  session.restore.mockResolvedValueOnce(true)
  await run()
  expect(start).toHaveBeenCalledOnce()
  expect(view.googleSlot.hidden).toBe(true)
  expect(view.authRetry.hidden).toBe(true)
  expect(invalidate).not.toHaveBeenCalled()
})
