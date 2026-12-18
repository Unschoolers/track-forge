import type { PaintChoice, PaintColor } from '@/domain/progression/carPaint'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { CarId } from '@/domain/model'
import { randomGridPositions } from '@/domain/race/startGrid'
import { MAX_PLAYERS, type Control } from './controlProtocol'
import type { NearbyLobby } from './nearbyLobby'
import type { PoseRacer } from './nearbyPoseSync'
import { DEFAULT_PLAYER_IDENTITY, type PlayerIdentity } from './playerIdentity'
import { RemoteGhost } from './raceWire'

export type RaceLineup = Omit<Extract<Control, { type: 'lineup' }>, 'type' | 'round'>

/** Retain the pairing even when several racers share a car model. */
export interface RaceVehicleFinish {
  readonly car: CarId
  readonly paint: PaintChoice
  readonly skin?: VehicleSkinId
  readonly local?: boolean
}

interface LocalCosmetics {
  name: string | undefined
  paint(car: CarId): PaintChoice
  skin(car: CarId): VehicleSkinId | undefined
  neonColor(): PaintColor | undefined
}

/** Construct a single host-authoritative lineup, including unique spawn positions. */
export function createHostLineup(local: LocalCosmetics & { car: CarId; identity: PlayerIdentity }, guests: ReadonlyMap<string, number>, lobby: NearbyLobby, matchHostCar = false) {
  const cars: (CarId | null)[] = Array(MAX_PLAYERS).fill(null)
  const identities: (PlayerIdentity | null)[] = Array(MAX_PLAYERS).fill(null)
  const names: (string | null)[] = Array(MAX_PLAYERS).fill(null)
  const paints: (PaintChoice | null)[] = Array(MAX_PLAYERS).fill(null)
  const skins: (VehicleSkinId | null)[] = Array(MAX_PLAYERS).fill(null)
  const neonColors: (PaintColor | null)[] = Array(MAX_PLAYERS).fill(null)
  cars[0] = local.car
  identities[0] = local.identity
  paints[0] = local.paint(local.car)
  skins[0] = local.skin(local.car) ?? null
  neonColors[0] = local.neonColor() ?? null
  names[0] = local.name ?? null
  for (const [id, slot] of guests) {
    const guest = lobby.peer(id)
    if (!guest) return
    cars[slot] = matchHostCar ? local.car : guest.car
    identities[slot] = guest.identity
    paints[slot] = matchHostCar ? paints[0] : guest.paint ?? 'factory'
    skins[slot] = guest.skin ?? null
    neonColors[slot] = guest.neonColor ?? null
    names[slot] = guest.name ?? null
  }
  // Assign one unique spawn pad per connected racer, including the host.
  // This order is chosen once and sent unchanged to every Android device.
  const occupied = [0, ...guests.values()].sort((a, b) => a - b)
  const shuffled = randomGridPositions(occupied.length, () =>
    (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32)
  const positions: (number | null)[] = Array(MAX_PLAYERS).fill(null)
  occupied.forEach((slot, index) => {
    const position = shuffled[index]
    if (position === undefined) throw new Error('Missing shuffled Nearby grid position.')
    positions[slot] = position
  })
  return { cars, identities, positions, names, paints, skins, neonColors }
}

export function populateLineupRacers(lineup: RaceLineup, local: LocalCosmetics & { slot: number }, racers: Map<number, PoseRacer>): void {
  lineup.cars.forEach((car, slot) => {
    const name = lineup.names?.[slot] ?? (slot === local.slot ? local.name : undefined)
    const skin = car ? slot === local.slot ? local.skin(car) : lineup.skins?.[slot] ?? undefined : undefined
    const neonColor = slot === local.slot ? local.neonColor() : lineup.neonColors?.[slot] ?? undefined
    if (car) racers.set(slot, {
      ghost: new RemoteGhost(car), identity: lineup.identities[slot] ?? DEFAULT_PLAYER_IDENTITY,
      paint: lineup.paints?.[slot] ?? (slot === local.slot ? local.paint(car) : 'factory'),
      ...(skin ? { skin } : {}), ...(neonColor ? { neonColor } : {}),
      ...(name ? { name } : {}),
    })
  })
}
