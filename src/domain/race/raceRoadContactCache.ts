import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { getVehicleStepContext, type VehicleStepContext } from '@/domain/race/trackContext'

interface ContactEntry {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly index: number
  readonly grounded: boolean
  readonly player: boolean
  readonly context: VehicleStepContext
}

const MAX_CONTACTS = 8
// Immutable race snapshots own the cache. Do not retain other ticks or
// reuse the context if the previous support influences ramp selection.
const raceContacts = new WeakMap<RaceState, ContactEntry[]>()

function sameContact(entry: ContactEntry, vehicle: RaceVehicle): boolean {
  return Object.is(entry.x, vehicle.x) && Object.is(entry.y, vehicle.y) &&
    Object.is(entry.z, vehicle.z) && Object.is(entry.index, vehicle.pathIndex) &&
    entry.grounded === vehicle.grounded && entry.player === vehicle.player
}

/** Only called for the canonical route window without previous support. */
export function cachedRaceRoadContact(race: RaceState, vehicle: RaceVehicle, radius: number | undefined): VehicleStepContext {
  let cache = raceContacts.get(race)
  if (!cache) {
    cache = []
    raceContacts.set(race, cache)
  }
  for (const entry of cache) {
    if (sameContact(entry, vehicle)) return entry.context
  }
  const context = getVehicleStepContext(race.path, vehicle, undefined, radius)
  if (cache.length >= MAX_CONTACTS) cache.shift()
  cache.push({ x: vehicle.x, y: vehicle.y, z: vehicle.z, index: vehicle.pathIndex,
    grounded: vehicle.grounded, player: vehicle.player, context })
  return context
}
