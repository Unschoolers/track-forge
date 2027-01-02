import { CAR_SPECS } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import { DRIFT_FEEDBACK_TIMING, type DriftScore } from '@/domain/race/driftScoring'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { RaceResult, RaceSetup } from './raceSessionTypes'
import type { FeedbackPort } from '@/application/ports/feedback'

const GRIP_HAPTICS = { minimumSpeed: 70, onsetSlipRatio: 0.085, fullSlipRatio: 0.26 }
const CHAIN_WARNING_FRACTION = 0.8
const CHAIN_WARNING_AT_TICK = Math.floor(DRIFT_FEEDBACK_TIMING.link * CHAIN_WARNING_FRACTION)

export function routeFinishFeedback(feedback: FeedbackPort, result: RaceResult, game: RaceSetup['playground']): void {
  feedback.silenceContinuous()
  if (result.outcome === 'abandoned' || result.outcome === 'timeout') return
  if (game && game.read().outcome !== 'complete') return
  feedback.handle({ type: 'finish', place: result.playerPlace, newRecord: result.newRecord })
}

export interface DriftFeedbackCues {
  readonly qualified: boolean
  readonly multiplier: boolean
  readonly chainWarning: boolean
}

const NO_DRIFT_FEEDBACK: DriftFeedbackCues = { qualified: false, multiplier: false, chainWarning: false }

/** Coalesce scoring edges across fixed ticks in one presentation frame. */
export function driftFeedbackForTick(
  previous: DriftScore, current: DriftScore, pending = NO_DRIFT_FEEDBACK,
): DriftFeedbackCues | undefined {
  if (current.finished || (current.ticksSinceScore > DRIFT_FEEDBACK_TIMING.link && current.runTicks === 0)) return undefined
  const qualified = pending.qualified || current.runTicks === DRIFT_FEEDBACK_TIMING.qualification
  const multiplier = pending.multiplier || current.multiplier > previous.multiplier
  const chainWarning = driftChainWarning(previous, current, pending.chainWarning)
  return qualified || multiplier || chainWarning ? { qualified, multiplier, chainWarning } : undefined
}

function driftChainWarning(previous: DriftScore, current: DriftScore, pending: boolean): boolean {
  if (current.linkedCorners.length === 0 || current.ticksSinceScore >= DRIFT_FEEDBACK_TIMING.link) return false
  return current.ticksSinceScore >= CHAIN_WARNING_AT_TICK &&
    (pending || previous.ticksSinceScore < CHAIN_WARNING_AT_TICK)
}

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

function gripLossStrength(player: RaceState['vehicles'][number], enabled: boolean): number {
  if (!enabled || !player.grounded || player.onCurb || player.currentSurface === 'grass' || player.speed < GRIP_HAPTICS.minimumSpeed) return 0
  // The lateral share of speed gives a gradual cue as body slip builds, without angle math on each tick.
  return clamp((player.slip / player.speed - GRIP_HAPTICS.onsetSlipRatio) /
    (GRIP_HAPTICS.fullSlipRatio - GRIP_HAPTICS.onsetSlipRatio), 0, 1)
}

function routeEngine(feedback: FeedbackPort, player: RaceState['vehicles'][number], input: DriverInput, speedRatio: number): void {
  feedback.handle({
    type: 'engine',
    car: player.car,
    boost: player.driftBoost,
    speedRatio,
    throttle: player.braking ? 0 : input.throttle,
    cornering: Math.min(1, Math.abs(input.steering)),
  })
}

function routeTireFeedback(feedback: FeedbackPort, player: RaceState['vehicles'][number], speedRatio: number, allowGripHaptics: boolean): void {
  const airborne = !player.grounded
  const surfaceSpeed = airborne ? 0 : speedRatio
  feedback.handle({
    type: 'surface',
    surface: player.currentSurface,
    speedRatio: surfaceSpeed,
    grounded: player.grounded,
  })
  const gripLoss = gripLossStrength(player, allowGripHaptics)
  feedback.handle({
    type: 'tire-slip',
    strength: !airborne && player.slip > 8 ? Math.min(1, player.slip / 80) : 0,
    speedRatio: surfaceSpeed,
    surface: player.currentSurface,
    ...(gripLoss > 0 ? { gripLoss } : {}),
  })
}

interface RaceFeedbackStep {
  readonly events: ReturnType<RaceStep>['events']
  readonly peakLanding: number
  readonly boostIgnited?: boolean
  readonly drift?: DriftFeedbackCues | undefined
}

/** Translate race state/events to continuous and one-shot feedback commands. */
function routeJumpFeedback(feedback: FeedbackPort, player: RaceState['vehicles'][number], events: RaceFeedbackStep['events'], peakLanding: number): boolean {
  let jumpLanding: number | undefined
  for (const event of events) {
    if (event.type === 'vehicle-jumped' && event.vehicleId === player.id) {
      feedback.handle({ type: 'jump-takeoff', strength: Math.min(1, event.speed / CAR_SPECS[player.car].max) })
    } else if (event.type === 'vehicle-landed' && event.vehicleId === player.id && event.jump) {
      jumpLanding = Math.max(jumpLanding ?? 0, event.strength)
    }
  }
  if (jumpLanding !== undefined) {
    feedback.handle({ type: 'landing', strength: jumpLanding, jump: true })
    return true
  }
  if (peakLanding <= 0.1) return false
  feedback.handle({ type: 'landing', strength: peakLanding })
  return true
}

function routeCurbFeedback(feedback: FeedbackPort, events: RaceFeedbackStep['events'], playerId: string): boolean {
  let hitCurb = false
  for (const event of events) {
    if (event.type !== 'curb-hit' || event.vehicleId !== playerId) continue
    hitCurb = true
    feedback.handle({ type: 'curb', speed: event.speed })
  }
  return hitCurb
}

function routeDriftFeedback(feedback: FeedbackPort, drift: DriftFeedbackCues): void {
  if (drift.multiplier) feedback.handle({ type: 'drift-multiplier' })
  else if (drift.qualified) feedback.handle({ type: 'drift-qualified' })
  if (drift.chainWarning) feedback.handle({ type: 'drift-chain-warning' })
}

export function routeRaceFeedback(
  feedback: FeedbackPort,
  state: RaceState,
  input: DriverInput,
  { events, peakLanding, boostIgnited = false, drift }: RaceFeedbackStep,
): void {
  const player = state.vehicles.find((vehicle) => vehicle.player)
  const speedRatio = player ? Math.min(1, player.speed / CAR_SPECS[player.car].max) : 0
  if (player) routeEngine(feedback, player, input, speedRatio)
  const landed = player ? routeJumpFeedback(feedback, player, events, peakLanding) : false
  const hitCurb = routeCurbFeedback(feedback, events, player?.id ?? 'player')
  if (drift) routeDriftFeedback(feedback, drift)
  if (player) {
    routeTireFeedback(feedback, player, speedRatio, !landed && !hitCurb && !boostIgnited)
    routeRivalFeedback(feedback, state, player)
  }
  if (boostIgnited) feedback.handle({ type: 'boost-ignition' })
}
