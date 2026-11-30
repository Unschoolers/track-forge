import { afterEach, expect, it, vi } from 'vitest'
import { runStartupCloudSync } from '@/application/progression/startupCloudSync'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('reports actual stages and completes without waiting for the deadline', async () => {
  const report = vi.fn()
  await expect(runStartupCloudSync(async (signal, update) => {
    expect(signal.aborted).toBe(false)
    update(.3, 'Synchronizing quests')
    update(1, 'Cloud synchronization complete')
  }, report)).resolves.toBe('complete')
  expect(report.mock.calls).toEqual([[.3, 'Synchronizing quests'], [1, 'Cloud synchronization complete']])
})

it('defers slow work, aborts its signal and ignores late progress', async () => {
  vi.useFakeTimers()
  const report = vi.fn()
  let release!: () => void
  let aborted = false
  const result = runStartupCloudSync(async (signal, update) => {
    update(.1, 'Connecting Google account')
    await new Promise<void>(resolve => { release = resolve })
    aborted = signal.aborted
    update(1, 'Late progress')
  }, report)
  await vi.advanceTimersByTimeAsync(5000)
  await expect(result).resolves.toBe('deferred')
  release()
  await Promise.resolve()
  expect(aborted).toBe(true)
  expect(report.mock.calls).toEqual([[.1, 'Connecting Google account']])
})

it('continues boot when cloud synchronization fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const failure = new Error('Network unavailable')
  await expect(runStartupCloudSync(async () => { throw failure }, vi.fn())).resolves.toBe('deferred')
  expect(warn).toHaveBeenCalledWith('Startup cloud synchronization deferred:', failure)
})
