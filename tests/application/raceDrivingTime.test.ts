import { expect, it, vi } from 'vitest'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

const track = createStarterTrack(asTrackId('driving-time'), 1)
const setup = { car: 'blue', difficulty: 'normal', laps: 2 } as const
const input = { steering: 0, throttle: 1, braking: false }

function harness(rehearsalKey?: () => string | undefined) {
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 }, drivingTicks, flushDrivingTime, ...(rehearsalKey ? { rehearsalKey } : {}),
  })
  return { session, drivingTicks, flushDrivingTime }
}

it('counts running fixed ticks only and flushes on pause, restart, and abandonment', () => {
  const { session, drivingTicks, flushDrivingTime } = harness()
  session.start(track, setup)
  flushDrivingTime.mockClear()
  session.advance(3.7, input)
  expect(drivingTicks).not.toHaveBeenCalled()
  session.advance(0.1, input)
  expect(drivingTicks).toHaveBeenCalledExactlyOnceWith(6)
  session.setPaused(true)
  expect(flushDrivingTime).toHaveBeenCalledOnce()
  session.advance(0.1, input)
  expect(drivingTicks).toHaveBeenCalledOnce()
  session.setPaused(false)
  session.restart()
  expect(flushDrivingTime).toHaveBeenCalledTimes(2)
  session.abandon()
  expect(flushDrivingTime).toHaveBeenCalledTimes(3)
  session.destroy()
})

it('excludes skin trials, private Cup practice and rehearsals', () => {
  const { session, drivingTicks } = harness()
  for (const variant of [{ ...setup, skinTrial: 'green:monster-truck' as const }, { ...setup, cupPractice: true as const }]) {
    session.start(track, variant)
    session.advance(3.7, input)
    session.advance(0.1, input)
  }
  session.startProofCapture(track, { car: 'blue', laps: 1, seed: 123 }, undefined, 'private')
  session.advance(3.7, input)
  session.advance(0.1, input)
  expect(drivingTicks).not.toHaveBeenCalled()
  session.destroy()
  const rehearsal = harness(() => 'private')
  rehearsal.session.start(track, setup)
  rehearsal.session.advance(3.7, input)
  rehearsal.session.advance(0.1, input)
  expect(rehearsal.drivingTicks).not.toHaveBeenCalled()
  rehearsal.session.destroy()
})

it('counts ranked and official Cup proof runs while excluding private certification', () => {
  const { session, drivingTicks, flushDrivingTime } = harness()
  const ranked = { car: 'blue', laps: 1, seed: 123 } as const
  const official = { ...ranked, cup: { attemptId: '11111111-1111-4111-8111-111111111111',
    revision: 'a'.repeat(64), roundIndex: 0, lighting: track.lighting, weather: 'clear' as const } }
  for (const proof of [ranked, official]) {
    session.startProofCapture(track, proof)
    session.advance(3.7, input)
    session.advance(0.1, input)
    session.setPaused(true)
  }
  expect(drivingTicks).toHaveBeenCalledTimes(2)
  expect(drivingTicks).toHaveBeenCalledWith(6)
  session.startProofCapture(track, official, undefined, 'private')
  session.advance(3.7, input)
  session.advance(0.1, input)
  expect(drivingTicks).toHaveBeenCalledTimes(2)
  session.abandon()
  expect(flushDrivingTime).toHaveBeenCalled()
  session.destroy()
})
