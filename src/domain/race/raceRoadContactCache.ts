import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { getVehicleStepContext, type VehicleStepContext } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/roadPathTypes'

type ContactVehicle = Pick<RaceVehicle, 'x' | 'y' | 'z' | 'pathIndex' | 'grounded' | 'player'>

interface ContactEntry {
  x: number
  y: number
  z: number
  index: number
  grounded: boolean
  player: boolean
  radius: number | undefined
  context: VehicleStepContext
}

interface ContactRing {
  readonly entries: ContactEntry[]
  cursor: number
}

const MAX_CONTACTS = 8
// Immutable compiled paths own a bounded ring. Neither race snapshots nor
// mutable vehicles are retained. Rebuilt tracks get independent caches.
const roadContacts = new WeakMap<RoadPath, ContactRing>()
const localRoadContacts = new WeakMap<RoadPath, ContactRing>()

function sameContact(entry: ContactEntry, vehicle: ContactVehicle, radius: number | undefined): boolean {
  return Object.is(entry.radius, radius) && Object.is(entry.x, vehicle.x) && Object.is(entry.y, vehicle.y) &&
    Object.is(entry.z, vehicle.z) && Object.is(entry.index, vehicle.pathIndex) &&
    entry.grounded === vehicle.grounded && entry.player === vehicle.player
}

function rememberContact(cache: ContactRing, vehicle: ContactVehicle, radius: number | undefined, context: VehicleStepContext): void {
  const entry = cache.entries[cache.cursor]
  if (entry) {
    entry.x = vehicle.x
    entry.y = vehicle.y
    entry.z = vehicle.z
    entry.index = vehicle.pathIndex
    entry.grounded = vehicle.grounded
    entry.player = vehicle.player
    entry.radius = radius
    entry.context = context
  } else {
    cache.entries.push({ x: vehicle.x, y: vehicle.y, z: vehicle.z, index: vehicle.pathIndex,
      grounded: vehicle.grounded, player: vehicle.player, radius, context })
  }
  cache.cursor = (cache.cursor + 1) % MAX_CONTACTS
}

/** Only called when previous support cannot influence the road selection. */
export function cachedRaceRoadContact(race: Pick<RaceState, 'path'>, vehicle: ContactVehicle, radius: number | undefined, localOnly = false): VehicleStepContext {
  const contacts = localOnly ? localRoadContacts : roadContacts
  let cache = contacts.get(race.path)
  if (!cache) {
    cache = { entries: [], cursor: 0 }
    contacts.set(race.path, cache)
  }
  const lastIndex = cache.cursor === 0 ? cache.entries.length - 1 : cache.cursor - 1
  const recent = cache.entries[lastIndex]
  if (recent && sameContact(recent, vehicle, radius)) return recent.context
  let index = lastIndex === 0 ? cache.entries.length - 1 : lastIndex - 1
  for (let offset = 1; offset < cache.entries.length; offset++) {
    const entry = cache.entries[index]
    if (entry && sameContact(entry, vehicle, radius)) return entry.context
    index = index === 0 ? cache.entries.length - 1 : index - 1
  }
  const context = getVehicleStepContext(race.path, vehicle, undefined, radius, localOnly)
  rememberContact(cache, vehicle, radius, context)
  return context
}
