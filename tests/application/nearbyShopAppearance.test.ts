// @vitest-environment node
import { assert, expect, it, vi } from 'vitest'
import { decodeControl, encodeControl, NEARBY_WIRE_PROTOCOL_VERSION, type Control } from '@/application/multiplayer/controlProtocol'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { DEFAULT_PLAYER_IDENTITY as identity } from '@/application/multiplayer/playerIdentity'
import { Packet } from '@/application/multiplayer/raceWire'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { nearbyTrack as track } from '../fixtures/nearbyRace'

const version = NEARBY_WIRE_PROTOCOL_VERSION
const ready = { type: 'ready', car: 'blue', identity, accepted: true, choice: 1, protocolVersion: version } satisfies Control
const full = { finish: 'pearlescent', streaks: 'gold', smoke: 'violet' } as const

function packet(message: unknown): Uint8Array {
  return new Uint8Array([Packet.Control, ...new TextEncoder().encode(JSON.stringify(message))])
}

it('retains legacy Ready and validates the optional Shop finish and each independent color', () => {
  expect(decodeControl(encodeControl(ready))).toEqual(ready)
  const current = { ...ready, appearance: full }
  expect(decodeControl(encodeControl(current))).toEqual(current)
  for (const appearance of [null, [], { finish: 'mirror' }, { streaks: 'whitewash' }, { smoke: 17 },
    { ...full, coins: 100 }, { ...full, car: 'red' }]) {
    expect(decodeControl(packet({ ...ready, appearance }))).toBeNull()
  }
})

it('rejects cosmetic data on an unassigned slot in both reliable roster and lineup', () => {
  const lobby = { type: 'lobby', round: 0, revision: 1, players: [
    { slot: 0, car: 'blue', name: null, accepted: true, choice: 1, appearance: full },
    { slot: 1, car: null, name: null, accepted: false, choice: 0 },
  ] } satisfies Control
  expect(decodeControl(encodeControl(lobby))).toEqual(lobby)
  const empty = { ...lobby.players[1], appearance: full }
  expect(decodeControl(packet({ ...lobby, players: [lobby.players[0], empty] }))).toBeNull()
  const lineup = {
    type: 'lineup', round: 0, cars: ['blue', ...Array(7).fill(null)], identities: [identity, ...Array(7).fill(null)],
    positions: [0, ...Array(7).fill(null)], appearances: [full, ...Array(7).fill(null)],
  } satisfies Control
  expect(decodeControl(encodeControl(lineup))).toEqual(lineup)
  expect(decodeControl(packet({ ...lineup, appearances: [full] }))).toBeNull()
  expect(decodeControl(packet({ ...lineup, appearances: [full, full, ...Array(6).fill(null)] }))).toBeNull()
})

it('freezes consent for the selected car and sends the updated confirmed cosmetics in the next round', async () => {
  const network = new NearbyNetwork()
  const host = new NearbyRace(network.endpoint('host'), () => true)
  const guest = new NearbyRace(network.endpoint('guest'), () => true)
  const different: ShopAppearance = { car: 'blue', paint: 'silver', finish: 'chrome', streaks: 'gold', smoke: 'cyan' }
  const original: ShopAppearance = { car: 'red', paint: 'gold', finish: 'metallic', neon: 'green' }
  let equipped = original
  host.setAppearanceProvider(() => different)
  guest.setAppearanceProvider(car => ({ ...equipped, car }))
  try {
    host.host({ track, laps: 2, lighting: 'day', car: 'blue' })
    await vi.waitFor(() => expect(host.snapshot().phase).toBe('hosting'), { interval: 5 })
    guest.scan('red')
    await vi.waitFor(() => expect(guest.snapshot().rooms).toHaveLength(1), { interval: 5 })
    guest.connect('host')
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('waiting'), { interval: 5 })
    host.start()
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('lobby'), { interval: 5 })

    guest.setLobbyReady(true)
    equipped = { ...original, finish: 'pearlescent', smoke: 'violet' }
    await vi.waitFor(() => expect(guest.snapshot().lobbyPlayers[1]).toMatchObject({ appearance: { finish: 'metallic' } }), { interval: 5 })
    host.setLobbyReady(true)
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('staging'), { interval: 5 })
    expect(host.paintChoices().find(player => player.slot === 1)?.nearbyAppearance).toEqual(original)
    expect(guest.paintChoices().find(player => player.slot === 0)?.nearbyAppearance).toEqual(different)
    host.sceneReady()
    guest.sceneReady()
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('racing'), { interval: 5 })

    host.finish(35)
    guest.finish(38)
    await vi.waitFor(() => expect(host.snapshot().canRematch).toBe(true), { interval: 5 })
    assert(host.setMatchHostCar(true))
    host.start()
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('lobby'), { interval: 5 })
    guest.setLobbyReady(true)
    host.setLobbyReady(true)
    await vi.waitFor(() => expect(guest.snapshot().phase).toBe('staging'), { interval: 5 })
    expect(host.paintChoices().find(player => player.slot === 1)?.nearbyAppearance).toEqual({
      ...equipped, car: 'blue', paint: 'silver',
    })
  } finally {
    host.destroy()
    guest.destroy()
  }
})
