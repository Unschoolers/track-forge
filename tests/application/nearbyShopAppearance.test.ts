// @vitest-environment node
import { assert, expect, it, vi } from 'vitest'
import { decodeControl, encodeControl, NEARBY_WIRE_PROTOCOL_VERSION, type Control } from '@/application/multiplayer/controlProtocol'
import { localLineupAppearance } from '@/application/multiplayer/nearbyRaceLineup'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { DEFAULT_PLAYER_IDENTITY as identity } from '@/application/multiplayer/playerIdentity'
import { decodePose, encodePose, NEARBY_TIRE_ACTIVITY, Packet, POSE_BYTES, RemoteGhost } from '@/application/multiplayer/raceWire'
import { NearbyPoseSync, type PoseRacer } from '@/application/multiplayer/nearbyPoseSync'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { nearbyCar, nearbyTrack as track } from '../fixtures/nearbyRace'

const version = NEARBY_WIRE_PROTOCOL_VERSION
const ready = { type: 'ready', car: 'blue', identity, accepted: true, choice: 1, protocolVersion: version } satisfies Control
const full = { finish: 'pearlescent', streaks: 'gold', smoke: 'violet', lightTrails: 'turquoise' } as const

function packet(message: unknown): Uint8Array {
  return new Uint8Array([Packet.Control, ...new TextEncoder().encode(JSON.stringify(message))])
}

it('retains legacy Ready and validates the optional Shop finish and each independent color', () => {
  expect(decodeControl(encodeControl(ready))).toEqual(ready)
  const current = { ...ready, appearance: full }
  expect(decodeControl(encodeControl(current))).toEqual(current)
  for (const appearance of [null, [], { finish: 'mirror' }, { streaks: 'whitewash' }, { smoke: 17 }, { lightTrails: 'whitewash' },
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
  const different: ShopAppearance = { car: 'blue', paint: 'silver', finish: 'chrome', streaks: 'gold', smoke: 'cyan', lightTrails: 'violet' }
  const original: ShopAppearance = { car: 'red', paint: 'gold', finish: 'metallic', neon: 'green', lightTrails: 'cyan' }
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
    expect(localLineupAppearance(guest.paintChoices(), 'red')).toEqual(original)
    expect(localLineupAppearance(guest.paintChoices(), 'blue')).toBeUndefined()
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
    const rematch = { ...equipped, car: 'blue', paint: 'silver' }
    expect(host.paintChoices().find(player => player.slot === 1)?.nearbyAppearance).toEqual(rematch)
    expect(localLineupAppearance(guest.paintChoices(), 'blue')).toEqual(rematch)
  } finally {
    host.destroy()
    guest.destroy()
  }
})


it('retains all appearances on a full v11 lineup with maximum Studio skin IDs and Unicode names', () => {
  const skin = `studio:yellow:${'a'.repeat(73)}@${'b'.repeat(64)}` as const
  const lineup = {
    type: 'lineup', round: 0, cars: Array(8).fill('yellow'), identities: Array(8).fill(identity),
    positions: Array.from({ length: 8 }, (_, index) => index), names: Array(8).fill('漢'.repeat(24)),
    paints: Array(8).fill('turquoise'), skins: Array(8).fill(skin), neonColors: Array(8).fill('turquoise'),
    appearances: Array(8).fill(full),
  } satisfies Control
  const bytes = encodeControl(lineup)
  expect(bytes.byteLength).toBeGreaterThan(2048)
  expect(bytes.byteLength).toBeLessThanOrEqual(4096)
  expect(decodeControl(bytes)).toEqual(lineup)
})

it('keeps pose size fixed, rejects unknown activities and encodes asphalt tire smoke and streaks independently', () => {
  const vehicle = { ...nearbyCar('blue', 0), currentSurface: 'street' as const, speed: 100, grounded: true, braking: false, slip: 60 }
  const pose = (changes = {}) => encodePose(1, 1, 0, { vehicle: { ...vehicle, ...changes }, round: 0, sampleTimeMs: 0 })
  const bytes = pose()
  expect(bytes).toHaveLength(POSE_BYTES)
  expect(POSE_BYTES).toBe(24)
  expect(decodePose(bytes)?.tireActivity).toBe(NEARBY_TIRE_ACTIVITY.streaks | NEARBY_TIRE_ACTIVITY.smoke)
  expect(decodePose(pose({ braking: true, slip: 0 }))?.tireActivity).toBe(NEARBY_TIRE_ACTIVITY.streaks | NEARBY_TIRE_ACTIVITY.smoke)
  expect(decodePose(pose({ braking: true, speed: 65 }))?.tireActivity).toBe(NEARBY_TIRE_ACTIVITY.streaks)
  expect(decodePose(pose({ slip: 30 }))?.tireActivity).toBe(NEARBY_TIRE_ACTIVITY.smoke)
  expect(decodePose(pose({ grounded: false }))?.tireActivity).toBe(0)
  expect(decodePose(pose({ currentSurface: 'dirt' }))?.tireActivity).toBe(0)
  expect(decodePose(bytes.subarray(0, POSE_BYTES - 1))).toBeNull()
  bytes[POSE_BYTES - 1] = 4
  expect(decodePose(bytes)).toBeNull()
})

it('uses the source sample when interpolating and rejects stale activity after a recovery', () => {
  let now = 1_000
  const sync = new NearbyPoseSync(async () => undefined, () => now)
  sync.setStartAt(1_000)
  const racers = new Map<number, PoseRacer>([[1, { ghost: new RemoteGhost('blue'), identity }]])
  const moving = { ...nearbyCar('blue', 0), currentSurface: 'street' as const, speed: 100, grounded: true, braking: false, slip: 50 }
  const drift = encodePose(1, 1, 0, { vehicle: moving, sampleTimeMs: 0, round: 0 })
  const brake = encodePose(1, 2, 1, { vehicle: { ...moving, x: 150, braking: true, speed: 65 }, sampleTimeMs: 50, round: 0 })
  sync.receive(drift, false, 1, 0, racers)
  now = 1_050
  sync.receive(brake, false, 1, 0, racers)
  now = 1_100
  expect(sync.remotePoses(racers, 0)[0]).toMatchObject({
    slot: 1, x: 0, sampleTimeMs: 1_000, sampleSequence: 1, recovery: 0,
    tireActivity: NEARBY_TIRE_ACTIVITY.streaks | NEARBY_TIRE_ACTIVITY.smoke,
  })
  now = 1_200
  sync.receive(drift, false, 1, 0, racers)
  expect(sync.remotePoses(racers, 0)[0]).toMatchObject({
    slot: 1, x: 150, sampleTimeMs: 1_050, sampleSequence: 2, recovery: 1, tireActivity: NEARBY_TIRE_ACTIVITY.streaks,
  })
  now = 1_301
  const held = sync.remotePoses(racers, 0)[0]
  expect(held).toMatchObject({ x: 150, slot: 1 })
  expect(held).not.toHaveProperty('tireActivity')
  expect(held).not.toHaveProperty('sampleSequence')
})
