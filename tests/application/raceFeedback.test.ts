import { expect, it, vi } from 'vitest'
import { HapticsAdapter } from '@/infrastructure/feedback/hapticsAdapter'
import type { FeedbackPort } from '@/application/ports/feedback'
import { driftFeedbackForTick, routeRaceFeedback, type DriftFeedbackCues } from '@/application/race/raceFeedback'
import { asTrackId } from '@/domain/model'
import { advanceDriftScore, DRIFT_FEEDBACK_TIMING, initialDriftScore, type DriftScore } from '@/domain/race/driftScoring'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'

it('routes only the local jump cue and silences tire contact while airborne', () => {
  const track = createStarterTrack(asTrackId('jump-feedback'), 1)
  const state = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'red', difficulty: 'normal', laps: 1 })
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player fixture')
  const feedback: FeedbackPort = { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() }
  const input = { steering: 0, throttle: 1, braking: false }
  const flight = { ...state, vehicles: [{ ...player, jumpFlight: true, grounded: false, speed: 180, slip: 40 }] }
  routeRaceFeedback(feedback, flight, input, { events: [
    { type: 'vehicle-jumped', vehicleId: 'rival', speed: 180, x: 0, y: 0 },
    { type: 'vehicle-jumped', vehicleId: player.id, speed: 180, x: 0, y: 0 },
  ], peakLanding: 0 })
  expect(vi.mocked(feedback.handle).mock.calls.filter(([event]) => event.type === 'jump-takeoff')).toHaveLength(1)
  expect(feedback.handle).toHaveBeenCalledWith({ type: 'surface', surface: player.currentSurface, speedRatio: 0, grounded: false })
  expect(feedback.handle).toHaveBeenCalledWith({ type: 'tire-slip', surface: player.currentSurface, speedRatio: 0, strength: 0 })
})

it('plays the jump impact when the player touches grass, then resumes the grass rumble', () => {
  const track = createStarterTrack(asTrackId('grass-landing-feedback'), 1)
  const state = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'red', difficulty: 'normal', laps: 1 })
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player fixture')
  let now = 0
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const feedback = new HapticsAdapter(vibrate, true, () => now)
  const input = { steering: 0, throttle: 1, braking: false }
  const grassPlayer = { ...player, currentSurface: 'grass' as const, grounded: true, speed: 180 }
  const flight = { ...state, vehicles: [{ ...grassPlayer, grounded: false, jumpFlight: true }] }
  routeRaceFeedback(feedback, flight, input, { events: [], peakLanding: 0 })
  expect(vibrate).not.toHaveBeenCalled()
  const landed = { ...state, vehicles: [grassPlayer] }
  routeRaceFeedback(feedback, landed, input, { events: [
    { type: 'vehicle-landed', vehicleId: player.id, strength: 1, jump: true },
    { type: 'curb-hit', vehicleId: player.id, speed: 180 },
  ], peakLanding: 1 })
  expect(vibrate).toHaveBeenLastCalledWith([66, 18, 24])
  now = 50
  routeRaceFeedback(feedback, landed, input, { events: [], peakLanding: 0 })
  expect(vibrate).toHaveBeenLastCalledWith([66, 18, 24])
  now = 250
  routeRaceFeedback(feedback, landed, input, { events: [], peakLanding: 0 })
  expect(vibrate).toHaveBeenLastCalledWith([expect.any(Number)])
})

it('adds progressive grip feedback on road and gives a jump or curb priority', () => {
  const track = createStarterTrack(asTrackId('grip-feedback'), 1)
  const state = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'red', difficulty: 'normal', laps: 1 })
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player fixture')
  const handle = vi.fn<FeedbackPort['handle']>()
  const feedback = { unlock: vi.fn(), setEnabled: vi.fn(), handle, silenceContinuous: vi.fn(), destroy: vi.fn() }
  const input = { steering: 0.4, throttle: 1, braking: false }
  const road = { ...player, speed: 150, currentSurface: 'street' as const, grounded: true }
  const step = { events: [], peakLanding: 0 }
  routeRaceFeedback(feedback, { ...state, vehicles: [{ ...road, slip: 22 }] }, input, step)
  const mild = handle.mock.calls.find(([event]) => event.type === 'tire-slip')?.[0]
  handle.mockClear()
  routeRaceFeedback(feedback, { ...state, vehicles: [{ ...road, slip: 42 }] }, input, step)
  const high = handle.mock.calls.find(([event]) => event.type === 'tire-slip')?.[0]
  expect(mild?.type === 'tire-slip' && mild.gripLoss).toBeGreaterThan(0)
  expect(high?.type === 'tire-slip' && high.gripLoss).toBe(1)

  handle.mockClear()
  routeRaceFeedback(feedback, { ...state, vehicles: [{ ...road, slip: 42 }] }, input, {
    events: [{ type: 'curb-hit', vehicleId: player.id, speed: 150 }], peakLanding: 0,
  })
  expect(handle).toHaveBeenCalledWith({ type: 'tire-slip', strength: 42 / 80, surface: 'street', speedRatio: expect.any(Number) })

  handle.mockClear()
  routeRaceFeedback(feedback, { ...state, vehicles: [{ ...road, slip: 42 }] }, input, {
    events: [{ type: 'vehicle-landed', vehicleId: player.id, strength: 0.18, jump: true }], peakLanding: 0.18,
  })
  expect(handle).toHaveBeenCalledWith({ type: 'landing', strength: 0.18, jump: true })
  expect(handle).toHaveBeenCalledWith({ type: 'tire-slip', strength: 42 / 80, surface: 'street', speedRatio: expect.any(Number) })
})

function scoreTicks(score: DriftScore, ticks: number, corner: number): DriftScore {
  for (let tick = 0; tick < ticks; tick += 1) {
    score = advanceDriftScore(score, { eligible: corner !== 0, corner, recovered: false, outOfBounds: false, finished: false })
  }
  return score
}

it('marks qualification and a linked multiplier only on their scoring tick', () => {
  const { qualification } = DRIFT_FEEDBACK_TIMING
  const almostQualified = scoreTicks(initialDriftScore(), qualification - 1, 1)
  const qualified = scoreTicks(almostQualified, 1, 1)
  expect(driftFeedbackForTick(initialDriftScore(), almostQualified)).toBeUndefined()
  expect(driftFeedbackForTick(almostQualified, qualified)).toEqual({ qualified: true, multiplier: false, chainWarning: false })
  expect(driftFeedbackForTick(qualified, scoreTicks(qualified, 1, 1))).toBeUndefined()

  const almostLinked = scoreTicks(qualified, qualification - 1, -2)
  const linked = scoreTicks(almostLinked, 1, -2)
  const cue = driftFeedbackForTick(almostLinked, linked)
  expect(cue).toEqual({ qualified: true, multiplier: true, chainWarning: false })
  expect(driftFeedbackForTick(linked, scoreTicks(linked, 1, -2), cue)).toEqual(cue)

  const track = createStarterTrack(asTrackId('drift-feedback'), 1)
  const state = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'red', difficulty: 'normal', laps: 1 })
  const handle = vi.fn<FeedbackPort['handle']>()
  const feedback = { unlock: vi.fn(), setEnabled: vi.fn(), handle, silenceContinuous: vi.fn(), destroy: vi.fn() }
  routeRaceFeedback(feedback, state, { steering: 0, throttle: 0, braking: false }, { events: [], peakLanding: 0, drift: cue })
  expect(handle.mock.calls.filter(([event]) => event.type.startsWith('drift-'))).toEqual([[{ type: 'drift-multiplier' }]])
})

it('warns once as the scoring clock approaches expiry and discards a warning if a catch-up tick scores', () => {
  const { qualification, link } = DRIFT_FEEDBACK_TIMING
  const qualified = scoreTicks(initialDriftScore(), qualification, 1)
  const warnings: Array<{ score: DriftScore; cue: DriftFeedbackCues }> = []
  let previous = qualified
  for (let tick = 1; tick <= link + 1; tick += 1) {
    const current = scoreTicks(previous, 1, 0)
    const cue = driftFeedbackForTick(previous, current)
    if (cue?.chainWarning) warnings.push({ score: current, cue })
    previous = current
  }
  expect(warnings).toHaveLength(1)
  const [warning] = warnings
  if (!warning) throw new Error('Missing warning fixture')
  expect(warning.score.ticksSinceScore).toBeGreaterThan(link * 0.75)
  expect(warning.score.ticksSinceScore).toBeLessThan(link)
  let pending: DriftFeedbackCues | undefined = warning.cue
  previous = warning.score
  for (let tick = 0; tick < qualification; tick += 1) {
    const current = scoreTicks(previous, 1, -2)
    pending = driftFeedbackForTick(previous, current, pending)
    previous = current
  }
  expect(pending).toEqual({ qualified: true, multiplier: true, chainWarning: false })
  expect(driftFeedbackForTick(warning.score, initialDriftScore(), warning.cue)).toBeUndefined()
})

it('routes the local drift state before ignition and drops road contact even on a non-jump crest', () => {
  const track = createStarterTrack(asTrackId('drift-audio'), 1)
  const state = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'green', difficulty: 'normal', laps: 1 })
  const feedback: FeedbackPort = { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() }
  const driftBoost = { phase: 'active' as const, charge: 0, remainingTicks: 59 }
  const vehicles = state.vehicles.map(vehicle => vehicle.player
    ? { ...vehicle, grounded: false, speed: 220, slip: 36, driftBoost }
    : vehicle)
  routeRaceFeedback(feedback, { ...state, vehicles }, { steering: .2, throttle: 1, braking: false },
    { events: [], peakLanding: 0, boostIgnited: true })
  expect(feedback.handle).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: 'engine', boost: driftBoost }))
  expect(feedback.handle).toHaveBeenCalledWith(expect.objectContaining({ type: 'surface', speedRatio: 0 }))
  expect(feedback.handle).toHaveBeenCalledWith(expect.objectContaining({ type: 'tire-slip', strength: 0 }))
  expect(feedback.handle).toHaveBeenLastCalledWith({ type: 'boost-ignition' })
})
