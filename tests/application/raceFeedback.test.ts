import { expect, it, vi } from 'vitest'
import { HapticsAdapter } from '@/infrastructure/feedback/hapticsAdapter'
import type { FeedbackPort } from '@/application/ports/feedback'
import { routeRaceFeedback } from '@/application/race/raceFeedback'
import { asTrackId } from '@/domain/model'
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
  expect(vibrate).toHaveBeenLastCalledWith(100)
  now = 50
  routeRaceFeedback(feedback, landed, input, { events: [], peakLanding: 0 })
  expect(vibrate).toHaveBeenLastCalledWith(100)
  now = 250
  routeRaceFeedback(feedback, landed, input, { events: [], peakLanding: 0 })
  expect(vibrate).toHaveBeenLastCalledWith([expect.any(Number)])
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
