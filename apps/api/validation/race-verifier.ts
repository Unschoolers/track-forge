import { parseSharedTrackImport } from '@/application/library/trackImport'
import { roadControlLength } from '@/domain/track/roadLength'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { createRace } from '@/domain/race/raceFactory'
import { recoverRacePlayer, stepSoloReplayTick } from '@/domain/race/raceEngine'
import { GhostRecording } from '@/application/race/ghostRecording'
import { decodeControls, replayRandom, validSetup, type ReplayOutcome, type ReplaySetup } from '../src/replayContract'

/** Headless stock solo time trial, fixed normal difficulty/default grid.
 * Bounded work; only authoritative inputs influence the simulation. */
export async function simulateReplay(content: string, setup: ReplaySetup, rawControls: unknown): Promise<ReplayOutcome> {
  if (!validSetup(setup)) throw new Error('Invalid replay setup.')
  const { controls } = decodeControls(rawControls)
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) return { finished: false, reason: parsed.message }
  const track = parsed.track
  if (track.points.length < EDITOR_LIMITS.minimumPoints || roadControlLength(track) > 20_000 ||
      track.terrain.cells.length > 2_000) return { finished: false, reason: 'Track exceeds verifier preview limits.' }
  const routeKind = track.routeKind ?? 'circuit'
  const reversed = routeKind === 'circuit' && Boolean(track.start?.reversed)
  if (routeKind === 'point-to-point' && setup.laps !== 1) return { finished: false, reason: 'Stage requires one run.' }
  const path = buildRoadPath(track.points, track.terrain, 100_000, routeKind)
  if (!Number.isFinite(path.totalLength) || path.totalLength < EDITOR_LIMITS.minimumTrackLength ||
      path.totalLength > 20_000 || (routeKind === 'circuit' && !path.closed) ||
      (reversed && path.roadSurface.jumpLips.length)) return { finished: false, reason: 'Unsupported race route.' }
  const created = createRace({ path, routeKind, playerCar: setup.car, difficulty: 'normal', laps: setup.laps,
    startRatio: track.start?.ratio, reversed, recoveryCheckpoints: track.recoveryCheckpoints })
  let state = { ...created, phase: 'running' as const, countdown: 0, vehicles: created.vehicles.filter(vehicle => vehicle.player) } as typeof created
  const initial = state.vehicles[0]
  if (!initial) throw new Error('Missing replay player.')
  const ghost = new GhostRecording(initial)
  const random = replayRandom(setup.seed)
  const runTicks = (): ReplayOutcome => {
    for (const [count, steering, throttle, braking, recover] of controls) {
      for (let i = 0; i < count; i++) {
        // Match RaceSession.resetPlayer: an accepted manual reset occurs before
        // advancing the running tick. Ignored requests return the same state.
        if (recover === 1) {
          const recovered = recoverRacePlayer(state)
          if (recovered !== state) {
            const beforeReset = state.vehicles[0]
            const afterReset = recovered.vehicles[0]
            if (!beforeReset || !afterReset) throw new Error('Missing replay player during recovery.')
            ghost.recover(beforeReset, afterReset, state.elapsed)
            state = recovered
          }
        }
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
        if (state.phase === 'finished') {
          if (player.finishedAt === null || !Number.isFinite(player.finishedAt) || player.lap < state.totalLaps ||
              !next.events.some(event => event.type === 'race-finished' && event.reason === 'finished')) {
            return { finished: false, reason: 'Race did not finish legally.' }
          }
          const timeMicros = Math.round(player.finishedAt * 1_000_000)
          const frames = ghost.finish(player, timeMicros / 1_000_000)
          if (!frames || frames.length < 2 || timeMicros < 1) throw new Error('Missing generated ghost.')
          return { finished: true, ticks: state.tick, timeMicros, frames, routeKind, direction: reversed ? 'reverse' : 'forward' }
        }
        ghost.sample(player, state.elapsed)
      }
    }
    return { finished: false, reason: 'Replay ended before finish.' }
  }
  return runTicks()
}
