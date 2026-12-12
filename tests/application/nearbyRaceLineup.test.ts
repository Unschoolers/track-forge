// @vitest-environment node
import { assert, describe, expect, it } from 'vitest'
import { NearbyLobby } from '@/application/multiplayer/nearbyLobby'
import { createHostLineup } from '@/application/multiplayer/nearbyRaceLineup'
import type { PlayerIdentity } from '@/application/multiplayer/playerIdentity'

const hostIdentity: PlayerIdentity = { icon: 'crown', color: 'gold' }
const guestIdentity: PlayerIdentity = { icon: 'star', color: 'pink' }

function lobbyWithGuests(): NearbyLobby {
  const lobby = new NearbyLobby()
  for (const [id, car, paint] of [['guest', 'red', 'gold'], ['guest-2', 'green', 'teal']] as const) {
    lobby.receiveChoice(id, { car, paint, identity: guestIdentity, accepted: true, choice: 1 })
  }
  return lobby
}

describe('Nearby host lineup car matching', () => {
  it('matches guest car and paint to the host while retaining guest identity and skin', () => {
    const lineup = createHostLineup({
      car: 'blue', identity: hostIdentity, name: 'Host',
      paint: car => car === 'blue' ? 'silver' : 'factory',
      skin: () => undefined, neonColor: () => undefined,
    }, new Map([['guest', 1], ['guest-2', 2]]), lobbyWithGuests(), true)

    assert(lineup)
    expect(lineup.cars.slice(0, 3)).toEqual(['blue', 'blue', 'blue'])
    expect(lineup.paints.slice(0, 3)).toEqual(['silver', 'silver', 'silver'])
    expect(lineup.identities.slice(0, 3)).toEqual([hostIdentity, guestIdentity, guestIdentity])
  })

  it('keeps each guest selection when host matching is disabled', () => {
    const lineup = createHostLineup({
      car: 'blue', identity: hostIdentity, name: 'Host',
      paint: () => 'silver', skin: () => undefined, neonColor: () => undefined,
    }, new Map([['guest', 1], ['guest-2', 2]]), lobbyWithGuests())

    assert(lineup)
    expect(lineup.cars.slice(0, 3)).toEqual(['blue', 'red', 'green'])
    expect(lineup.paints.slice(0, 3)).toEqual(['silver', 'gold', 'teal'])
  })
})
