import type { PaintChoice, PaintColor } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { matchesVehicleSkin, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { CarId } from '@/domain/model'
import { randomGridPositions } from '@/domain/race/startGrid'
import { MAX_PLAYERS, type Control } from './controlProtocol'
import { nearbyShopAppearance, type NearbyAppearance, type NearbyCosmetics } from './nearbyAppearance'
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
  readonly slot?: number
  readonly nearbyAppearance?: ShopAppearance
}

export function lineupPaints(racers: ReadonlyMap<number, PoseRacer>, localSlot: number): RaceVehicleFinish[] {
  return [...racers].map(([slot, racer]) => ({
    slot, local: slot === localSlot, car: racer.ghost.car, paint: racer.paint ?? 'factory',
    ...(racer.skin ? { skin: racer.skin } : {}), ...(racer.nearbyAppearance ? { nearbyAppearance: racer.nearbyAppearance } : {}),
  }))
}

/** Use the same Ready snapshot for the driver and every peer, even if a later account refresh changed the Garage. */
export function localLineupAppearance(choices: readonly RaceVehicleFinish[] | undefined, car: CarId): ShopAppearance | undefined {
  const local = choices?.find(choice => choice.local && choice.car === car)
  if (!local) return undefined
  if (local.nearbyAppearance?.car === car) return local.nearbyAppearance
  return { car, paint: local.paint, skin: local.skin, finish: 'matte' }
}

interface LocalCosmetics {
  name: string | undefined
  paint(car: CarId): PaintChoice
  skin(car: CarId): VehicleSkinId | undefined
  neonColor(): PaintColor | undefined
  appearance?(car: CarId): NearbyAppearance | undefined
}

/** Construct a single host-authoritative lineup, including unique spawn positions. */
export function createHostLineup(local: LocalCosmetics & { car: CarId; identity: PlayerIdentity }, guests: ReadonlyMap<string, number>, lobby: NearbyLobby, matchHostCar = false) {
  const cars: (CarId | null)[] = Array(MAX_PLAYERS).fill(null)
  const identities: (PlayerIdentity | null)[] = Array(MAX_PLAYERS).fill(null)
  const names: (string | null)[] = Array(MAX_PLAYERS).fill(null)
  const paints: (PaintChoice | null)[] = Array(MAX_PLAYERS).fill(null)
  const skins: (VehicleSkinId | null)[] = Array(MAX_PLAYERS).fill(null)
  const neonColors: (PaintColor | null)[] = Array(MAX_PLAYERS).fill(null)
  const appearances: (NearbyAppearance | null)[] = Array(MAX_PLAYERS).fill(null)
  cars[0] = local.car
  identities[0] = local.identity
  paints[0] = local.paint(local.car)
  skins[0] = local.skin(local.car) ?? null
  neonColors[0] = local.neonColor() ?? null
  appearances[0] = local.appearance?.(local.car) ?? null
  names[0] = local.name ?? null
  for (const [id, slot] of guests) {
    const guest = lobby.peer(id)
    if (!guest) return
    cars[slot] = matchHostCar ? local.car : guest.car
    identities[slot] = guest.identity
    paints[slot] = matchHostCar ? paints[0] : guest.paint ?? 'factory'
    const carMatches = cars[slot] === guest.car
    skins[slot] = carMatches && guest.skin ? guest.skin : null
    neonColors[slot] = carMatches ? guest.neonColor ?? null : null
    appearances[slot] = carMatches ? guest.appearance ?? null : null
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
  return { cars, identities, positions, names, paints, skins, neonColors,
    ...(appearances.some(appearance => appearance !== null) ? { appearances } : {}) }
}

export function populateLineupRacers(lineup: RaceLineup, local: LocalCosmetics & { slot: number }, racers: Map<number, PoseRacer>): void {
  lineup.cars.forEach((car, slot) => {
    if (!car) return
    const cosmetics = lineupCosmetics(lineup, local, car, slot)
    const name = lineup.names?.[slot] ?? (slot === local.slot ? local.name : undefined)
    const nearbyAppearance = nearbyShopAppearance(car, cosmetics)
    const { paint, skin, neonColor } = cosmetics
    racers.set(slot, {
      ghost: new RemoteGhost(car), identity: lineup.identities[slot] ?? DEFAULT_PLAYER_IDENTITY,
      paint, ...(skin ? { skin } : {}), ...(neonColor ? { neonColor } : {}), ...(nearbyAppearance ? { nearbyAppearance } : {}), ...(name ? { name } : {}),
    })
  })
}

function lineupCosmetics(lineup: RaceLineup, local: LocalCosmetics & { slot: number }, car: CarId, slot: number): NearbyCosmetics {
  const own = slot === local.slot
  const skin = lineup.skins ? lineup.skins[slot] : own ? local.skin(car) : undefined
  const neonColor = lineup.neonColors ? lineup.neonColors[slot] : own ? local.neonColor() : undefined
  const appearance = lineup.appearances ? lineup.appearances[slot] : own ? local.appearance?.(car) : undefined
  return { paint: lineup.paints?.[slot] ?? (own ? local.paint(car) : 'factory'),
    ...(skin && matchesVehicleSkin(skin, car) ? { skin } : {}),
    ...(neonColor ? { neonColor } : {}), ...(appearance ? { appearance } : {}) }
}
