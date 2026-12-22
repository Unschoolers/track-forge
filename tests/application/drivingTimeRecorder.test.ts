import { expect, it, vi } from 'vitest'
import { DrivingTimeRecorder, type DrivingMinute, type DrivingOwner } from '@/application/progression/drivingTimeRecorder'

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

function harness() {
  let now = 120_000 + 10_000
  let owner: DrivingOwner | undefined = { userId: '123', epoch: 1 }
  const send = vi.fn<(owner: DrivingOwner, minutes: readonly DrivingMinute[]) => Promise<void>>(async () => undefined)
  const failed = vi.fn()
  const recorder = new DrivingTimeRecorder({ owner: () => owner, now: () => now, send, failed })
  return { recorder, send, failed, time: (value: number) => { now = value }, scope: (value: DrivingOwner | undefined) => { owner = value } }
}

it('coalesces actual ticks, preserves cumulative minutes across pauses and does not resend unchanged data', async () => {
  const { recorder, send } = harness()
  recorder.recordTicks(30)
  recorder.recordTicks(30)
  recorder.flush()
  await settle()
  expect(send).toHaveBeenLastCalledWith({ userId: '123', epoch: 1 }, [{ minute: 2, ms: 1000 }])
  recorder.flush()
  await settle()
  expect(send).toHaveBeenCalledTimes(1)
  recorder.recordTicks(60)
  recorder.flush()
  await settle()
  expect(send).toHaveBeenLastCalledWith({ userId: '123', epoch: 1 }, [{ minute: 2, ms: 2000 }])
})

it('splits fixed simulation ticks at UTC boundaries before a lifecycle flush', async () => {
  const { recorder, send, time } = harness()
  time(179_900)
  recorder.recordTicks(3)
  time(180_020)
  recorder.recordTicks(3)
  await settle()
  expect(send).not.toHaveBeenCalled()
  recorder.flush()
  await settle()
  expect(send).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith({ userId: '123', epoch: 1 }, [{ minute: 2, ms: 80 }, { minute: 3, ms: 20 }])
  recorder.flush()
  await settle()
  expect(send).toHaveBeenCalledOnce()
})

it('discards prior account and epoch data, including in-flight sends and signed-out ticks', async () => {
  const { recorder, send, scope } = harness()
  let complete!: () => void
  send.mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve }))
  recorder.recordTicks(60)
  recorder.flush()
  await settle()
  scope({ userId: '123', epoch: 2 })
  recorder.recordTicks(30)
  complete()
  await settle()
  recorder.flush()
  await settle()
  expect(send).toHaveBeenLastCalledWith({ userId: '123', epoch: 2 }, [{ minute: 2, ms: 500 }])
  scope(undefined)
  recorder.recordTicks(60)
  recorder.flush()
  await settle()
  expect(send).toHaveBeenCalledTimes(2)
})

it('retains failures only for bounded future flushes and discards expired buckets', async () => {
  const { recorder, send, failed, time, scope } = harness()
  send.mockRejectedValue(new Error('private failure'))
  recorder.recordTicks(60)
  for (let i = 0; i < 5; i++) { recorder.flush(); await settle() }
  expect(send).toHaveBeenCalledTimes(3)
  expect(failed).toHaveBeenCalledTimes(3)
  time(901_000)
  recorder.recordTicks(60)
  recorder.flush()
  await settle()
  expect(send).toHaveBeenLastCalledWith({ userId: '123', epoch: 1 }, [{ minute: 15, ms: 1000 }])
  scope(undefined)
  recorder.flush()
})

it('batches continuous driving every five minutes', async () => {
  const { recorder, send, time } = harness()
  recorder.recordTicks(60)
  time(180_100)
  recorder.recordTicks(3)
  time(360_100)
  recorder.recordTicks(3)
  await settle()
  expect(send).not.toHaveBeenCalled()
  time(420_100)
  recorder.recordTicks(3)
  await settle()
  expect(send).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith({ userId: '123', epoch: 1 }, [
    { minute: 2, ms: 1000 }, { minute: 3, ms: 50 }, { minute: 6, ms: 50 }, { minute: 7, ms: 50 },
  ])
})

it('retries a failed final flush after a delay and stops after three attempts', async () => {
  vi.useFakeTimers()
  try {
    const { recorder, send, failed } = harness()
    send.mockRejectedValue(new Error('private failure'))
    recorder.recordTicks(60)
    recorder.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(send).toHaveBeenCalledTimes(3)
    expect(failed).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(send).toHaveBeenCalledTimes(3)
  } finally { vi.useRealTimers() }
})

it('coalesces a pause during an in-flight send without losing later ticks', async () => {
  const { recorder, send } = harness()
  let complete!: () => void
  send.mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve }))
  recorder.recordTicks(30)
  recorder.flush()
  await settle()
  recorder.recordTicks(30)
  recorder.flush()
  complete()
  await settle()
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenLastCalledWith({ userId: '123', epoch: 1 }, [{ minute: 2, ms: 1000 }])
})
