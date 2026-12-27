import { CAR_SPECS } from '@/domain/config'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { FeedbackPort } from '@/application/ports/feedback'

/** Select the closest unfinished rival in one pass; equal distances keep the first car. */
function routeRivalFeedback(feedback: FeedbackPort, state: RaceState, player: RaceState['vehicles'][number]): void {
  let rival: RaceState['vehicles'][number] | undefined
  let nearestDistance = Infinity
  for (const vehicle of state.vehicles) {
    if (vehicle.player || vehicle.finishedAt !== null) continue
    const distance = Math.hypot(vehicle.x - player.x, vehicle.y - player.y)
    if (!rival || distance < nearestDistance) {
      rival = vehicle
      nearestDistance = distance
    }
  }
  if (!rival) {
    feedback.handle({ type: 'rival', car: undefined, proximity: 0, pan: 0, speedRatio: 0 })
    return
  }
  const dx = rival.x - player.x
  const dy = rival.y - player.y
  feedback.handle({
    type: 'rival',
    car: rival.car,
    proximity: Math.max(0, 1 - nearestDistance / 250),
    pan: nearestDistance > 0 ? Math.max(-1, Math.min(1, (-Math.sin(player.angle) * dx + Math.cos(player.angle) * dy) / nearestDistance)) : 0,
    speedRatio: Math.min(1, rival.speed / CAR_SPECS[rival.car].max),
  })
}

function routePlayerAudio(feedback: FeedbackPort, player: RaceState['vehicles'][number], input: DriverInput): void {
  const speedRatio = Math.min(
    1,
    player.speed / CAR_SPECS[player.car].max,
  )
  feedback.handle({
    type: 'engine',
    car: player.car,
    boost: player.driftBoost,
    speedRatio,
    throttle: player.braking ? 0 : input.throttle,
    cornering: Math.min(1, Math.abs(input.steering)),
  })
  const airborne = !player.grounded
  const surfaceSpeed = airborne ? 0 : speedRatio
  feedback.handle({
    type: 'surface',
    surface: player.currentSurface,
    speedRatio: surfaceSpeed,
    grounded: player.grounded,
  })
  feedback.handle({
    type: 'tire-slip',
    strength: !airborne && player.slip > 8 ? Math.min(1, player.slip / 80) : 0,
    speedRatio: surfaceSpeed,
    surface: player.currentSurface,
  })
}

interface RaceFeedbackStep {
  readonly events: ReturnType<RaceStep>['events']
  readonly peakLanding: number
  readonly boostIgnited?: boolean
}

/** Translate race state/events to continuous and one-shot feedback commands. */
function routeJumpFeedback(feedback: FeedbackPort, player: RaceState['vehicles'][number], events: RaceFeedbackStep['events'], peakLanding: number): void {
  for (const event of events) {
    if (event.type === 'vehicle-jumped' && event.vehicleId === player.id) {
      feedback.handle({ type: 'jump-takeoff', strength: Math.min(1, event.speed / CAR_SPECS[player.car].max) })
    }
  }
  const jumpLanding = events.find(event => event.type === 'vehicle-landed' && event.vehicleId === player.id && event.jump)
  const landing = jumpLanding?.type === 'vehicle-landed' ? Math.max(0.4, peakLanding, jumpLanding.strength) : peakLanding
  if (landing > 0.1) feedback.handle({ type: 'landing', strength: landing })
}

export function routeRaceFeedback(
  feedback: FeedbackPort,
  state: RaceState,
  input: DriverInput,
  { events, peakLanding, boostIgnited = false }: RaceFeedbackStep,
): void {
    const player = state.vehicles.find((vehicle) => vehicle.player)
    if (player) {
      routePlayerAudio(feedback, player, input)
      routeJumpFeedback(feedback, player, events, peakLanding)
      routeRivalFeedback(feedback, state, player)
    }
    if (boostIgnited) feedback.handle({ type: 'boost-ignition' })
    for (const event of events) {
      if (event.type === 'curb-hit' && event.vehicleId === 'player') {
        feedback.handle({
          type: 'curb',
          speed: event.speed,
        })
      }
    }
  }
