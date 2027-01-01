import { expect, it, vi } from 'vitest'
import type { FeedbackPort } from '@/application/ports/feedback'
import { RaceSession } from '@/application/race/raceSession'
import { driftTrack, street } from '@/domain/race/driftLayouts'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import type { CupReplayContext, ReplaySetup } from '@/domain/race/replayContract'
import { simulateCupDriftReplay } from '../../apps/api/validation/cupDriftReplay'

const course = freezeCupCourse(driftTrack({ routeKind: 'point-to-point', laps: 1, seconds: 25,
  points: street([{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 950, y: 0 }, { x: 1500, y: 0 }]),
}), `official-event-${'a'.repeat(64)}`)

type Conditions = Pick<CupReplayContext, 'lighting' | 'weather'>

function setup(seconds: number, conditions: Conditions = { lighting: 'day', weather: 'clear' }): ReplaySetup {
  return { car: 'blue', laps: 1, seed: 123,
    cup: { attemptId: '11111111-1111-4111-8111-111111111111', revision: 'b'.repeat(64),
      roundIndex: 1, ...conditions, driftSeconds: seconds } }
}

function createSession() {
  const feedback: FeedbackPort = { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() }
  const scoreStore = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  return { race: new RaceSession({ feedback, scoreStore, ghostStore, drivingTicks, random: { next: () => 0.5 } }),
    scoreStore, ghostStore, drivingTicks }
}

it('records applied auto throttle, disallows recovery and reproduces the exact Cup Drift finish', async () => {
  const { race, scoreStore, ghostStore, drivingTicks } = createSession()
  const ticket = setup(25, { lighting: 'night', weather: 'thunderstorm' })
  const controls = { steering: 0, throttle: 1, braking: false }
  race.startProofCapture(course, ticket, undefined, { driftAutoAccelerate: true })
  race.advance(4, controls)
  const beforeRecovery = race.snapshot()
  race.resetPlayer()
  expect(race.snapshot()).toBe(beforeRecovery)
  for (let frame = 0; frame < 100 && !race.snapshot().result; frame += 1) race.advance(0.2, controls)
  const capture = race.proofCaptureResult()
  const snapshot = race.snapshot()
  const trial = snapshot.setup?.driftTrial?.read()
  if (capture?.status !== 'complete' || trial?.status !== 'finished') throw new Error('Expected a completed Drift run.')
  expect(capture.controls.some(([, , throttle]) => throttle < 1)).toBe(true)
  expect(snapshot.setup).toMatchObject({ lighting: 'night', weather: 'thunderstorm' })
  expect(snapshot.result).toMatchObject({ outcome: 'finished', practiceOnly: true })
  const replay = await simulateCupDriftReplay(JSON.stringify(course), ticket, capture.controls)
  expect(replay).toMatchObject({ finished: true, timeMicros: Math.round(snapshot.telemetry.elapsed * 1_000_000),
    ticks: trial.ticks, driftPoints: trial.score.banked })
  expect(await simulateCupDriftReplay(JSON.stringify(course), setup(25), capture.controls)).toEqual(replay)
  expect(await simulateCupDriftReplay(JSON.stringify(course), setup(25, { lighting: 'day', weather: 'snowstorm' }), capture.controls)).toEqual(replay)
  expect(drivingTicks).toHaveBeenCalled()
  expect(scoreStore.record).not.toHaveBeenCalled()
  expect(ghostStore.record).not.toHaveBeenCalled()
  expect(race.diagnosticsReport()).toBeNull()
  race.destroy()
})

it('surfaces an official Drift timeout without creating a submit-ready tape', () => {
  const { race } = createSession()
  const controls = { steering: 0, throttle: 0, braking: false }
  race.startProofCapture(course, setup(10), undefined, { driftAutoAccelerate: false })
  race.advance(4, controls)
  for (let frame = 0; frame < 60 && !race.snapshot().result; frame += 1) race.advance(0.2, controls)
  expect(race.snapshot().result).toMatchObject({ outcome: 'timeout', playerTime: null, practiceOnly: true })
  expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ status: 'dnf', ticks: 600 })
  expect(race.proofCaptureResult()).toMatchObject({ status: 'unavailable' })
  race.destroy()
})
