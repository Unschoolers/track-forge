import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import type { RaceState } from '@/domain/race/raceState'
import type { RaceEvent } from '@/domain/race/raceEngine'
import type { RaceSetup } from './raceSessionTypes'
import { placePracticePlayer, safeSpawn } from './editorTestDrive'
import type { RaceCoaching } from './raceCoaching'

type Route = RaceCoaching['route']

function startIndex(route: Route, gate: number) {
  return gate === 1 ? route.startPathIndex : pendingTimingGateIndex(route, gate - 1)
}

export function safeSector(route: Route, gate: number): boolean {
  if (!Number.isInteger(gate) || gate < 1 || gate > finishGateNumber(route)) return false
  return Boolean(safeSpawn(route.path, startIndex(route, gate), route.reversed, 0))
}

export function sectorSetup(source: RaceSetup, gate: number): RaceSetup {
  return { car: source.car, difficulty: source.difficulty, laps: 1, mode: 'time-trial',
    ...(source.lighting && { lighting: source.lighting }), ...(source.weather && { weather: source.weather }),
    ...(source.playerTuning && { playerTuning: source.playerTuning }), sectorPractice: { gate, source } }
}

/** Keep the original road and checkpoint order. Only the practice car and its next required gate change. */
export function placeSectorPlayer(state: RaceState, gate: number): RaceState {
  if (!safeSector(state, gate)) throw new RangeError('Unsafe sector start')
  return placePracticePlayer(state, startIndex(state, gate), gate)
}

/** Stop the local drill at the engine's exact player crossing. Water still takes precedence. */
export function finishSector(state: RaceState, gate: number, events: readonly RaceEvent[]): RaceState {
  if (!events.length || events.some(event => event.type === 'race-finished' && event.reason === 'water')) return state
  const player = state.vehicles.find(driver => driver.player)
  if (!player) return state
  for (const event of events) {
    if (event.type !== 'gate-crossed' || event.gate !== gate || event.vehicleId !== player.id) continue
    return { ...state, phase: 'finished', elapsed: event.time, vehicles: [{ ...player, finishedAt: event.time }] }
  }
  return state
}
