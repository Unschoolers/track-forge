import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp, distance } from '@/domain/geometry/math'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { roadGateCrossingFraction, timingGateCrossingRadius } from '@/domain/race/progress'
import { type RaceEvent, type RaceStep, type RaceStepResult, stepRace } from '@/domain/race/raceEngine'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { coinRadius, PLAYGROUND_SECONDS, targetRadius, type ObjectivePoint, type PlaygroundProgress, type PlaygroundRules, type PlaygroundRun } from './model'
import { createPlaygroundDrive } from './drive'
import { COIN_DEADLINE_PROOF_VERSION, COIN_FINISH_PROOF_VERSION, LEGACY_ARCADE_PROOF_VERSION, type ArcadeProofVersion } from './proof'

const CLOCK_EPSILON = 1e-9

interface PlaygroundTick {
  readonly frame: RaceStepResult
  readonly before: RaceVehicle
  readonly player: RaceVehicle
  readonly startedAt: number
}

interface PlaygroundPolicy {
  readonly seconds: number
  readonly freeDrive: boolean
  advance(progress: PlaygroundProgress, tick: PlaygroundTick): PlaygroundProgress
}

function timeLeft(deadline: number, time: number): number {
  const remaining = deadline - time
  return remaining <= CLOCK_EPSILON ? 0 : remaining
}

function timeBomb({ seconds, bonus, gateSeconds }: Extract<PlaygroundRules, { kind: 'time-bomb' }>): PlaygroundPolicy {
  // Absolute deadlines keep unspent seconds, with no per-tick scan or mutable clock to rewind.
  const deadlines = [seconds]
  for (const grant of gateSeconds ?? []) deadlines.push((deadlines.at(-1) ?? seconds) + grant)
  const deadlineAt = (count: number) => deadlines[count] ?? seconds + count * bonus
  return { seconds, freeDrive: false, advance(progress, { frame, player }) {
    let count = progress.count
    let deadline = deadlineAt(count)
    const finishGate = finishGateNumber(frame.state)
    for (const event of frame.events) {
      if (event.type !== 'gate-crossed' || event.vehicleId !== player.id) continue
      const remaining = timeLeft(deadline, event.time)
      if (remaining === 0) break
      if (event.gate === finishGate && player.finishedAt !== null) return { ...progress, count, remaining, outcome: 'complete' }
      if (event.gate !== finishGate) {
        count += 1
        deadline = deadlineAt(count)
      }
    }
    const remaining = timeLeft(deadline, frame.state.elapsed)
    return { ...progress, count, remaining, outcome: remaining === 0 ? 'timeout' : undefined }
  } }
}

interface CoinSweep {
  readonly until: number
  readonly includeEnd: boolean
}

const FULL_COIN_SWEEP: CoinSweep = { until: 1, includeEnd: true }

function inCoinSweep(fraction: number, { until, includeEnd }: CoinSweep): boolean {
  return fraction < until || (fraction === until && includeEnd)
}

function coinIsInReach(coin: ObjectivePoint, before: RaceVehicle, player: RaceVehicle, sweep: CoinSweep): boolean {
  const radius = coinRadius(coin)
  if (!before.grounded) return inCoinSweep(1, sweep) && distance(coin, player) <= radius
  const dx = player.x - before.x
  const dy = player.y - before.y
  const squaredLength = dx * dx + dy * dy
  if (squaredLength === 0) return distance(coin, player) <= radius
  const position = clamp(((coin.x - before.x) * dx + (coin.y - before.y) * dy) / squaredLength, 0, sweep.until)
  const closest = distance(coin, { x: before.x + position * dx, y: before.y + position * dy })
  // If the car is inside the pickup radius at the cutoff, it entered earlier.
  return closest < radius || (closest === radius && inCoinSweep(position, sweep))
}

function collectCoins(coins: readonly ObjectivePoint[], collected: ReadonlySet<number>, { player, before }: PlaygroundTick, sweep: CoinSweep): ReadonlySet<number> {
  if (!player.grounded) return collected
  let next: Set<number> | undefined
  for (const [index, coin] of coins.entries()) {
    if (collected.has(index) || !coinIsInReach(coin, before, player, sweep)) continue
    next ??= new Set(collected)
    next.add(index)
  }
  return next ?? collected
}

// Free driving resets sector progress. Test the physical stripe independently of checkpoints.
function coinFinishFraction({ frame, before, player }: PlaygroundTick): number | undefined {
  const race = frame.state
  if (race.path.closed) return
  const finish = pendingTimingGateIndex(race, finishGateNumber(race))
  return roadGateCrossingFraction(race.path, before, player, finish, {
    reversed: race.reversed, roadRadius: timingGateCrossingRadius(ROAD_GEOMETRY.onRoadRadius, true),
    roadEnvelopeRadius: ROAD_GEOMETRY.onRoadRadius,
  })
}

function coinSweepBeforeDeadline(seconds: number, remaining: number, tick: PlaygroundTick, sweepFinalTick: boolean): CoinSweep | undefined {
  if (remaining > 0) return FULL_COIN_SWEEP
  if (!sweepFinalTick) return
  const startRemaining = timeLeft(seconds, tick.startedAt)
  if (startRemaining === 0) return
  const duration = tick.frame.state.elapsed - tick.startedAt
  return { until: Math.min(1, (startRemaining - CLOCK_EPSILON) / duration), includeEnd: false }
}

function coinTimeout(count: number): 'complete' | 'timeout' {
  return count > 0 ? 'complete' : 'timeout'
}

function playerRecovered({ frame, player }: PlaygroundTick): boolean {
  return frame.events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === player.id)
}

function coinRush(coins: readonly ObjectivePoint[], seconds: number, { useFinish, sweepFinalTick }: {
  readonly useFinish: boolean
  readonly sweepFinalTick: boolean
}): PlaygroundPolicy {
  return { seconds, freeDrive: true, advance(progress, tick) {
    const remaining = timeLeft(seconds, tick.frame.state.elapsed)
    const sweep = coinSweepBeforeDeadline(seconds, remaining, tick, sweepFinalTick)
    if (!sweep || playerRecovered(tick)) {
      return remaining === 0 ? { ...progress, remaining, outcome: coinTimeout(progress.count) } : { ...progress, remaining }
    }
    const crossing = useFinish ? coinFinishFraction(tick) : undefined
    if (crossing !== undefined && inCoinSweep(crossing, sweep)) {
      const collected = collectCoins(coins, progress.collected, tick, { until: crossing, includeEnd: true })
      if (collected.size > 0) return { remaining, count: collected.size, collected, outcome: 'complete' }
    }
    // A zero-coin pass stays live, so later pickups can count through the clock.
    const collected = collectCoins(coins, progress.collected, tick, sweep)
    const count = collected.size
    const outcome = remaining === 0 ? coinTimeout(count) : count === coins.length ? 'complete' : undefined
    return { remaining, count, collected, outcome }
  } }
}

function precisionJump(target: ObjectivePoint, seconds: number): PlaygroundPolicy {
  return { seconds, freeDrive: true, advance(progress, { frame, player }) {
    const remaining = timeLeft(seconds, frame.state.elapsed)
    if (remaining === 0) return { ...progress, remaining, outcome: 'timeout' }
    const landed = frame.events.some(event => event.type === 'vehicle-landed' && event.jump === true && event.vehicleId === player.id)
    if (!landed) return { ...progress, remaining }
    const landingDistance = distance(target, player)
    return { ...progress, remaining, distance: landingDistance, outcome: landingDistance <= targetRadius(target) ? 'complete' : 'miss' }
  } }
}

function playgroundPolicy(rules: PlaygroundRules, version: ArcadeProofVersion, hasCoinFinish: boolean): PlaygroundPolicy {
  switch (rules.kind) {
    case 'time-bomb': return timeBomb(rules)
    case 'coin-rush': return coinRush(rules.coins, rules.seconds ?? PLAYGROUND_SECONDS, {
      useFinish: version === COIN_FINISH_PROOF_VERSION || (version === COIN_DEADLINE_PROOF_VERSION && hasCoinFinish),
      sweepFinalTick: version === COIN_DEADLINE_PROOF_VERSION,
    })
    case 'precision-jump': return precisionJump(rules.target, rules.seconds ?? PLAYGROUND_SECONDS)
  }
}

function keepFreeDriveEvent(event: RaceEvent): boolean {
  return event.type !== 'gate-crossed' && event.type !== 'vehicle-finished' &&
    (event.type !== 'race-finished' || event.reason === 'water')
}

/** Keep the ordinary car's post-recovery pose without advancing the race's finish or gate countdown. */
function freeDriveFrame({ frame, before, player }: PlaygroundTick): RaceStepResult {
  const { state } = frame
  const finished = player.finishedAt !== null
  const progressChanged = before.lap !== player.lap || before.nextSector !== player.nextSector || finished
  return {
    state: {
      ...state, missedCheckpoint: undefined, phase: finished ? 'running' : state.phase,
      vehicles: progressChanged ? state.vehicles.map(vehicle => vehicle === player
        ? { ...player, lap: before.lap, nextSector: before.nextSector, finishedAt: null }
        : vehicle) : state.vehicles,
    },
    events: frame.events.filter(keepFreeDriveEvent),
  }
}

function hasWaterFinish(events: readonly RaceEvent[]): boolean {
  return events.some(event => event.type === 'race-finished' && event.reason === 'water')
}

function finishAttempt(frame: RaceStepResult, outcome: PlaygroundProgress['outcome']): RaceStepResult {
  if (!outcome || outcome === 'water' || (outcome === 'complete' && frame.state.phase === 'finished')) return frame
  const { state } = frame
  return {
    state: { ...state, phase: 'finished', missedCheckpoint: undefined,
      vehicles: state.vehicles.map(vehicle => vehicle.player
        ? { ...vehicle, finishedAt: outcome === 'complete' ? state.elapsed : null }
        : vehicle),
    },
    events: [...frame.events.filter(event => event.type !== 'race-finished' && event.type !== 'vehicle-finished'), { type: 'race-finished', reason: 'finished' }],
  }
}

function playerIn(state: RaceState): RaceVehicle | undefined {
  return state.vehicles.find(vehicle => vehicle.player)
}

export function createPlaygroundRun(rules: PlaygroundRules, version: ArcadeProofVersion = COIN_FINISH_PROOF_VERSION, hasCoinFinish = false): PlaygroundRun {
  const drive = version === LEGACY_ARCADE_PROOF_VERSION ? undefined : createPlaygroundDrive()
  const advance = drive?.step ?? stepRace
  const policy = playgroundPolicy(rules, version, hasCoinFinish)
  const initial = (): PlaygroundProgress => ({ remaining: policy.seconds, count: 0, collected: new Set() })
  let progress = initial()
  const step: RaceStep = (state, input, deltaSeconds, random, observeAiDecision) => {
    if (progress.outcome) return { state, events: [] }
    const frame = advance(state, input, deltaSeconds, random, observeAiDecision)
    if (frame.state === state) return frame
    const before = playerIn(state)
    const player = playerIn(frame.state)
    if (!before || !player) return frame
    const tick = { frame, before, player, startedAt: state.elapsed }
    if (hasWaterFinish(frame.events)) {
      const remaining = timeLeft(progress.remaining, frame.state.elapsed - state.elapsed)
      progress = { ...progress, remaining, outcome: 'water' }
    } else {
      progress = policy.advance(progress, tick)
    }
    return finishAttempt(policy.freeDrive ? freeDriveFrame(tick) : frame, progress.outcome)
  }
  return { rules, step, reset: () => { drive?.reset(); progress = initial() }, read: () => progress }
}
