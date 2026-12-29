// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { raceLoadProgress } from '@/presentation/raceLoadProgress'
import { queueRaceLoad, runRaceLoad, type RaceLoadWork } from '@/phaser/rendering/raceLoad'

vi.mock('phaser', () => ({ default: { Loader: { File: class {} } } }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function fixture() {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  let resolve: () => void = () => { throw new Error('Task is not initialized') }
  const promise = new Promise<void>(done => { resolve = done })
  const resume = { promise, resolve }
  vi.stubGlobal('scheduler', { yield: vi.fn(() => resume.promise) })
  const events = new Map<string, () => void>()
  const load = { addFile: vi.fn(), nextFile: vi.fn() }
  const scene = {
    load, events: {
      once: (event: string, listener: () => void) => events.set(event, listener),
      off: (event: string) => events.delete(event),
    },
  } as unknown as Phaser.Scene
  const session = {} as RaceSessionPort
  const progress = raceLoadProgress(session)
  const discard = vi.fn()
  const finished = vi.fn()
  const closed = vi.fn()
  function* work() {
    try {
      yield 0
      now += 9
      yield 0.5
      finished()
      yield 1
    } finally {
      closed()
    }
  }
  const start = (job: RaceLoadWork = work()) => {
    queueRaceLoad(scene, session, job, discard)
    const file: Phaser.Loader.File = load.addFile.mock.calls[0]?.[0]
    file.load()
    return file
  }
  return { load, start, events, progress, finished, closed, resume, discard, work }
}

it('gates Phaser creation until the remaining atlas steps complete across tasks', async () => {
  const { load, start, events, progress, finished, resume, discard } = fixture()
  const file = start()
  expect(progress.current).toBe(0.5)
  expect(finished).not.toHaveBeenCalled()
  expect(load.nextFile).not.toHaveBeenCalled()
  resume.resolve()
  await vi.waitFor(() => expect(load.nextFile).toHaveBeenCalledWith(file, true))
  expect(finished).toHaveBeenCalledOnce()
  // Other Phaser images can still be in flight after the last atlas page.
  expect(progress.current).toBe(1)
  events.get('create')?.()
  expect(progress.current).toBeUndefined()
  expect(events.size).toBe(0)
  expect(discard).not.toHaveBeenCalled()
})

it('releases a completed preview if another file is still pending when the scene stops', async () => {
  const { start, events, discard, progress } = fixture()
  start((function* () {})())
  await Promise.resolve()
  events.get('shutdown')?.()
  expect(discard).toHaveBeenCalledOnce()
  expect(progress.current).toBeUndefined()
  expect(events.size).toBe(0)
})

it.each(['shutdown', 'destroy'])('closes interrupted work on %s without advancing a restarted loader', async event => {
  const { load, start, events, progress, finished, closed, resume, discard } = fixture()
  start()
  events.get(event)?.()
  progress.report(0.1)
  resume.resolve()
  await resume.promise
  await Promise.resolve()
  expect(load.nextFile).not.toHaveBeenCalled()
  expect(finished).not.toHaveBeenCalled()
  expect(closed).toHaveBeenCalledOnce()
  expect(discard).toHaveBeenCalledOnce()
  expect(progress.current).toBe(0.1)
})

it('finishes an already warm atlas without a timer or reentrant loader callback', async () => {
  const { start, load } = fixture()
  const file = start((function* () {})())
  expect(load.nextFile).not.toHaveBeenCalled()
  await Promise.resolve()
  expect(load.nextFile).toHaveBeenCalledWith(file, true)
})

it('reports failed preparation and releases the loader for the normal scene fallback', async () => {
  const { load, start, discard, progress } = fixture()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const failure = new Error('upload failed')
  const file = start((function* () { yield 0.2; throw failure })())
  await Promise.resolve()
  expect(log).toHaveBeenCalledWith(expect.any(String), failure)
  expect(discard).toHaveBeenCalledOnce()
  expect(load.nextFile).toHaveBeenCalledWith(file, false)
  expect(progress.current).toBeUndefined()
})

it('coalesces title updates by slice and propagates a failed bake to startup recovery', async () => {
  const { work, resume } = fixture()
  const report = vi.fn()
  const loading = runRaceLoad(work(), report)
  expect(report.mock.calls).toEqual([[0], [0.5]])
  resume.resolve()
  await loading
  expect(report.mock.calls).toEqual([[0], [0.5], [1]])
  function* failed() {
    yield 0.1
    throw new Error('missing ground')
  }
  await expect(runRaceLoad(failed(), report)).rejects.toThrow('missing ground')
})
