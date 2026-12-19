import { beforeEach, expect, it, vi } from 'vitest'
import type { InvocationContext, Timer } from '@azure/functions'

const mocks = vi.hoisted(() => ({ register: vi.fn(), config: vi.fn(), repository: vi.fn(), cleanup: vi.fn(), ready: vi.fn(), process: vi.fn(), retry: vi.fn(), log: vi.fn() }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerTimer: mocks.register }))
vi.mock('../../src/infrastructure/backendException.js', () => ({ logBackendException: mocks.log }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: mocks.config }))
vi.mock('../../src/account/guestCleanup.js', () => ({ runGuestCleanupPage: mocks.cleanup }))
vi.mock('../../src/account/guestCleanupStore.js', () => ({ createGuestCleanupRepository: mocks.repository }))
vi.mock('../../src/account/guestDeletionWorker.js', () => ({ readyGuestDeletions: mocks.ready, processGuestDeletionJob: mocks.process, retryGuestDeletion: mocks.retry }))
import { processGuestCleanup } from '../../src/account/guestCleanupTimer.js'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.config.mockReturnValue('config')
  mocks.repository.mockReturnValue('repository')
  mocks.ready.mockResolvedValue([{ userId: 'guest-fixture' }])
})

it('processes a bounded guest cleanup page and queue', async () => {
  const context = {} as InvocationContext
  await processGuestCleanup({} as Timer, context)
  expect(mocks.cleanup).toHaveBeenCalledWith('repository', { now: expect.any(Number), dryRun: false })
  expect(mocks.process).toHaveBeenCalledWith('config', { userId: 'guest-fixture' }, expect.any(Number))
})

it('logs processing failures and schedules a retry', async () => {
  mocks.process.mockRejectedValue(new Error('fixture failure'))
  await processGuestCleanup({} as Timer, {} as InvocationContext)
  expect(mocks.log).toHaveBeenCalledTimes(1)
  expect(mocks.retry).toHaveBeenCalledWith('config', { userId: 'guest-fixture' }, expect.any(Number))
})
