import { afterEach, expect, it, vi } from 'vitest'
import { AutomaticCloudSync } from '@/application/progression/automaticCloudSync'
import { CloudHttpError } from '@/application/progression/cloudHttp'

function setup() {
  let owner = 'alice'
  let busy = true
  const run = vi.fn()
  const scheduler = new AutomaticCloudSync({
    owner: () => owner,
    canQueue: () => true,
    isDestroyed: () => false,
    isOnline: () => true,
    isIdleHome: () => true,
    isBusy: () => busy,
    publish: () => {},
    run,
    synchronize: async () => 'done',
  })
  return {
    scheduler, run,
    setOwner: (value: string) => { owner = value },
    setBusy: (value: boolean) => { busy = value },
  }
}

afterEach(() => vi.useRealTimers())

it('coalesces overlapping automatic requests while a cloud operation is busy', () => {
  const { scheduler, run, setBusy } = setup()
  scheduler.queueAutomaticSync(true)
  scheduler.queueAutomaticSync(false)
  expect(scheduler.pendingFor('alice')).toBe(true)
  expect(run).not.toHaveBeenCalled()
  setBusy(false)
  scheduler.drainStartupFollowup()
  scheduler.drainStartupFollowup()
  expect(run).toHaveBeenCalledTimes(1)
  expect(scheduler.pendingFor('alice')).toBe(false)
  scheduler.destroy()
})

it('discards the previous account request rather than running it under a new owner', () => {
  const { scheduler, run, setOwner, setBusy } = setup()
  scheduler.queueAutomaticSync(true)
  setOwner('bob')
  setBusy(false)
  scheduler.drainStartupFollowup()
  expect(run).not.toHaveBeenCalled()
  expect(scheduler.pendingFor('alice')).toBe(false)
  scheduler.queueAutomaticSync(false)
  expect(run).toHaveBeenCalledTimes(1)
  scheduler.destroy()
})

it('retains a startup Retry-After and cancels the timer on teardown', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const { scheduler, run, setBusy } = setup()
  scheduler.rememberStartupRetry(new CloudHttpError('throttled', 429, 61_000))
  expect(scheduler.retryAtFor('alice')).toBe(61_000)
  setBusy(false)
  scheduler.queueAutomaticSync(true)
  vi.advanceTimersByTime(59_999)
  expect(run).not.toHaveBeenCalled()
  scheduler.destroy()
  vi.advanceTimersByTime(1000)
  expect(run).not.toHaveBeenCalled()
})

it('runs the deferred request after the server retry deadline', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const { scheduler, run, setBusy } = setup()
  scheduler.rememberStartupRetry(new CloudHttpError('throttled', 429, 61_000))
  setBusy(false)
  scheduler.queueAutomaticSync(true)
  vi.advanceTimersByTime(60_000)
  expect(run).toHaveBeenCalledTimes(1)
  expect(scheduler.isWaiting()).toBe(false)
  scheduler.destroy()
})


it('schedules normal Cup finalization without treating it as an account failure', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const { scheduler, run, setBusy } = setup()
  scheduler.deferCupFinalization('alice')
  expect(scheduler.pendingFor('alice')).toBe(true)
  expect(scheduler.retryAtFor('alice')).toBe(61_000)
  expect(scheduler.isWaiting()).toBe(false)
  setBusy(false)
  scheduler.drainStartupFollowup()
  vi.advanceTimersByTime(59_999)
  expect(run).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(run).toHaveBeenCalledOnce()
  scheduler.destroy()
})

it('retains the delayed Cup check while backgrounded and never retries for a different account', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const { scheduler, run, setBusy, setOwner } = setup()
  scheduler.deferCupFinalization('alice')
  setBusy(false)
  scheduler.drainStartupFollowup()
  scheduler.setCloudForeground(false)
  vi.advanceTimersByTime(60_000)
  expect(run).not.toHaveBeenCalled()
  setOwner('bob')
  scheduler.setCloudForeground(true)
  expect(run).not.toHaveBeenCalled()
  expect(scheduler.pendingFor('alice')).toBe(false)
  scheduler.destroy()
})

it('never lets a normal Cup delay override a longer server retry deadline', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const { scheduler, run, setBusy } = setup()
  scheduler.rememberStartupRetry(new CloudHttpError('throttled', 429, 121_000))
  scheduler.deferCupFinalization('alice')
  expect(scheduler.retryAtFor('alice')).toBe(121_000)
  expect(scheduler.isWaiting()).toBe(true)
  setBusy(false)
  scheduler.drainStartupFollowup()
  vi.advanceTimersByTime(60_000)
  expect(run).not.toHaveBeenCalled()
  vi.advanceTimersByTime(60_000)
  expect(run).toHaveBeenCalledOnce()
  scheduler.destroy()
})
