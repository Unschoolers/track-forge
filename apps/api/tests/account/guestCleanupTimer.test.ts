import { beforeEach, expect, it, vi } from 'vitest'
import type { InvocationContext, Timer } from '@azure/functions'

const mocks = vi.hoisted(() => ({ register: vi.fn(), config: vi.fn(), repository: vi.fn(), cleanup: vi.fn(), cursor: vi.fn(), ready: vi.fn(), process: vi.fn(), retry: vi.fn(), log: vi.fn(), archiveReady: vi.fn(), archiveProcess: vi.fn(), archiveRetry: vi.fn() }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerTimer: mocks.register }))
vi.mock('../../src/infrastructure/backendException.js', () => ({ logBackendException: mocks.log }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: mocks.config }))
vi.mock('../../src/account/guestCleanupCursor.js', () => ({ runGuestCleanupScanPage: mocks.cleanup, guestCleanupCursorStore: mocks.cursor }))
vi.mock('../../src/account/guestCleanupStore.js', () => ({ createGuestCleanupRepository: mocks.repository }))
vi.mock('../../src/account/archiveDeletionWorker.js', () => ({ readyAccountArchives: mocks.archiveReady, processAccountArchive: mocks.archiveProcess, retryAccountArchive: mocks.archiveRetry }))
vi.mock('../../src/account/guestDeletionWorker.js', () => ({ readyGuestDeletions: mocks.ready, processGuestDeletionJob: mocks.process, retryGuestDeletion: mocks.retry }))
import { processGuestCleanup } from '../../src/account/guestCleanupTimer.js'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.config.mockReturnValue('config')
  mocks.repository.mockReturnValue('repository')
  mocks.cursor.mockReturnValue('cursor')
  mocks.archiveReady.mockResolvedValue([])
  mocks.ready.mockResolvedValue([{ userId: 'guest-fixture' }])
  mocks.process.mockReset()
  mocks.cleanup.mockReset()
})

it('processes a bounded guest cleanup page and queue', async () => {
  const context = {} as InvocationContext
  await processGuestCleanup({} as Timer, context)
  expect(mocks.cleanup).toHaveBeenCalledWith('repository', 'cursor', expect.any(Number))
  expect(mocks.process).toHaveBeenCalledWith('config', { userId: 'guest-fixture' }, expect.any(Number))
})

it('logs processing failures and schedules a retry', async () => {
  mocks.process.mockRejectedValue(new Error('fixture failure'))
  await processGuestCleanup({} as Timer, {} as InvocationContext)
  expect(mocks.log).toHaveBeenCalledTimes(1)
  expect(mocks.retry).toHaveBeenCalledWith('config', { userId: 'guest-fixture' }, expect.any(Number))
})

it('continues queued deletions when the scan fails', async () => {
  mocks.cleanup.mockRejectedValueOnce(new Error('scan failure'))
  await processGuestCleanup({} as Timer, {} as InvocationContext)
  expect(mocks.log).toHaveBeenCalledTimes(1)
  expect(mocks.process).toHaveBeenCalledTimes(1)
})

it('retries an archive failure while continuing the guest queue', async () => {
  mocks.archiveReady.mockResolvedValue([{ userId: 'archived' }])
  mocks.archiveProcess.mockRejectedValueOnce(new Error('archive failure'))
  await processGuestCleanup({} as Timer, {} as InvocationContext)
  expect(mocks.archiveRetry).toHaveBeenCalledWith('config', { userId: 'archived' }, expect.any(Number))
  expect(mocks.process).toHaveBeenCalledTimes(1)
})
