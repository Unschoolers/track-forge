import { expect, it } from 'vitest'
import { ProofCapture } from '@/application/race/proofCapture'
import { MAX_REPLAY_TICKS, decodeControls } from '@/domain/race/replayContract'

const setup = { car: 'blue' as const, laps: 1, seed: 42 }
const input = { steering: 0.123456789, throttle: 1, braking: false }

it('records exact input and recovery edges and returns defensive copies', () => {
  const capture = new ProofCapture(setup)
  capture.record(input, 1)
  capture.record(input, 2)
  capture.acceptedRecovery()
  capture.record(input, 3)
  capture.record({ ...input, braking: true }, 4)
  capture.finish(true)
  const completed = capture.snapshot()
  if (completed.status !== 'complete') throw new Error('Expected a complete tape.')
  expect(completed.controls).toEqual([[2, input.steering, 1, 0, 0], [1, input.steering, 1, 0, 1], [1, input.steering, 1, 1, 0]])
  expect(decodeControls(completed.controls).ticks).toBe(4)
  expect(capture.snapshot()).not.toBe(completed)
  expect(capture.snapshot()).toEqual(completed)
})

it('invalidates unrepresentable recovery, missing ticks, invalid input and unfinished runs', () => {
  const multiple = new ProofCapture(setup)
  multiple.acceptedRecovery()
  multiple.acceptedRecovery()
  expect(multiple.snapshot()).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('recoveries') })
  const missing = new ProofCapture(setup)
  missing.record(input, 2)
  expect(missing.snapshot()).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('sequence') })
  const malformed = new ProofCapture(setup)
  malformed.record({ ...input, steering: 2 }, 1)
  expect(malformed.snapshot()).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('control') })
  const unfinished = new ProofCapture(setup)
  unfinished.record(input, 1)
  unfinished.finish(false)
  expect(unfinished.snapshot()).toMatchObject({ status: 'unavailable' })
})

it('fails closed at the tick budget rather than silently downsampling', () => {
  const capture = new ProofCapture(setup)
  for (let tick = 1; tick <= MAX_REPLAY_TICKS + 1; tick++) capture.record(input, tick)
  capture.finish(true)
  expect(capture.snapshot()).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('budget') })
})
