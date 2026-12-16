import { CompiledReplayTracks } from './compiledReplayTracks'
import { createRace } from '@/domain/race/raceFactory'
import { recoverRacePlayer, stepSoloReplayTick } from '@/domain/race/raceEngine'
import { GhostRecording } from '@/application/race/ghostRecording'
import { decodeControls, replayRandom, validSetup, type ReplayOutcome, type ReplaySetup } from '../src/verification/replayContract'

const compiledTracks = new CompiledReplayTracks()

/** Final proof validation is independent of the control replay loop. */
function finishReplay(state: ReturnType<typeof createRace>, events: ReturnType<typeof stepSoloReplayTick>['events'],
  player: ReturnType<typeof createRace>['vehicles'][number], ghost: GhostRecording,
  route: { readonly routeKind: Extract<ReplayOutcome, { finished: true }>['routeKind']; readonly reversed: boolean }): ReplayOutcome {
  if (player.finishedAt === null || !Number.isFinite(player.finishedAt) || player.lap < state.totalLaps ||
      !events.some(event => event.type === 'race-finished' && event.reason === 'finished')) {
    return { finished: false, reason: 'Race did not finish legally.' }
  }
  const timeMicros = Math.round(player.finishedAt * 1_000_000)
  const frames = ghost.finish(player, timeMicros / 1_000_000)
  if (!frames || frames.length < 2 || timeMicros < 1) throw new Error('Missing generated ghost.')
  return { finished: true, ticks: state.tick, timeMicros, frames, routeKind: route.routeKind, direction: route.reversed ? 'reverse' : 'forward' }
}

function applyReplayRecovery(state: ReturnType<typeof createRace>, ghost: GhostRecording): ReturnType<typeof createRace> {
  const recovered = recoverRacePlayer(state)
  if (recovered === state) return state
  const beforeReset = state.vehicles[0]
  const afterReset = recovered.vehicles[0]
  if (!beforeReset || !afterReset) throw new Error('Missing replay player during recovery.')
  ghost.recover(beforeReset, afterReset, state.elapsed)
  return recovered
}

/** Headless stock solo time trial, fixed normal difficulty/default grid.
 * Bounded work; only authoritative inputs influence the simulation. */
export async function simulateReplay(content: string, setup: ReplaySetup, rawControls: unknown): Promise<ReplayOutcome> {
  if (!validSetup(setup)) throw new Error('Invalid replay setup.')
  const { controls } = decodeControls(rawControls)
  const compiled = await compiledTracks.get(content, setup.laps, setup.cup ? 'cup' : 'ranked')
  if (!compiled.ok) return { finished: false, reason: compiled.reason }
  const { path, routeKind, reversed, startRatio, recoveryCheckpoints } = compiled.geometry
  // Cup lighting and weather are presentation-only in the current physics
  // contract; they are bound to the proof hash, not a separate simulation.
  const created = createRace({ path, routeKind, playerCar: setup.car, difficulty: 'normal', laps: setup.laps,
    startRatio, reversed, recoveryCheckpoints })
  let state = { ...created, phase: 'running' as const, countdown: 0, vehicles: created.vehicles.filter(vehicle => vehicle.player) } as typeof created
  const initial = state.vehicles[0]
  if (!initial) throw new Error('Missing replay player.')
  const ghost = new GhostRecording(initial)
  const random = replayRandom(setup.seed)
  function advanceTick(steering: number, throttle: number, braking: number, recover: number): ReplayOutcome | undefined {
    // Match RaceSession.resetPlayer: an accepted manual reset occurs before
    // advancing the running tick. Ignored requests return the same state.
    if (recover === 1) state = applyReplayRecovery(state, ghost)
    const before = state.vehicles[0]
    const tick = state.tick + 1
    const next = stepSoloReplayTick(state, { tick, controls: { player: { steering, throttle, braking: braking === 1 } } }, random)
    state = next.state
    const player = state.vehicles[0]
    if (!player || !before) throw new Error('Missing replay player.')
    if (state.tick !== tick || ![player.x, player.y, player.z, player.angle, state.elapsed].every(Number.isFinite)) {
      throw new Error('Non-finite replay state.')
    }
    if (next.events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === player.id)) {
      ghost.recover(before, player, state.elapsed)
    }
    if (state.phase === 'finished') return finishReplay(state, next.events, player, ghost, { routeKind, reversed })
    ghost.sample(player, state.elapsed)
    return undefined
  }
  const runTicks = (): ReplayOutcome => {
    for (const [count, steering, throttle, braking, recover] of controls) {
      for (let i = 0; i < count; i++) {
        const outcome = advanceTick(steering, throttle, braking, recover)
        if (outcome) return outcome
      }
    }
    return { finished: false, reason: 'Replay ended before finish.' }
  }
  return runTicks()
}
