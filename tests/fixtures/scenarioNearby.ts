import { expect } from 'vitest'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { Course, Purpose } from '@/application/multiplayer/nearbyRaceContracts'
import type { CarId } from '@/domain/model'
import { NearbyNetwork } from './nearbyNetwork'
import { nearbyTrack } from './nearbyRace'
import { waitForUpdate } from './waitForUpdate'

export function createNearbyPair(network = new NearbyNetwork(), now?: () => number) {
  return {
    host: new NearbyRace(network.endpoint('host'), () => true, now),
    guest: new NearbyRace(network.endpoint('guest'), () => true, now),
  }
}

export async function hostRaceRoom(host: NearbyRace, course: Course = {
  track: nearbyTrack, laps: 2, lighting: 'day', car: 'blue',
}): Promise<void> {
  host.host(course)
  await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
}

export async function joinNearbyRoom(guest: NearbyRace, car: CarId = 'red', purpose: Purpose = 'race'): Promise<void> {
  guest.scan(car, purpose)
  await waitForUpdate(() => expect(guest.snapshot().rooms).toHaveLength(1))
  guest.connect('host')
}

export async function joinWaitingGuests(guests: readonly NearbyRace[]): Promise<void> {
  for (const guest of guests) {
    await joinNearbyRoom(guest)
    await waitForUpdate(() => expect(guest.snapshot().phase).toBe('waiting'))
  }
}

export async function readyEveryone(host: NearbyRace, guests: readonly NearbyRace[]): Promise<void> {
  host.start()
  await waitForUpdate(() => {
    expect(host.snapshot().phase).toBe('lobby')
    for (const guest of guests) expect(guest.snapshot().phase).toBe('lobby')
  })
  for (const guest of guests) guest.setLobbyReady(true)
  host.setLobbyReady(true)
}

export function waitForStaging(host: NearbyRace, guest: NearbyRace) {
  return waitForUpdate(() => {
    expect(host.snapshot().phase).toBe('staging')
    expect(guest.snapshot().phase).toBe('staging')
  })
}
