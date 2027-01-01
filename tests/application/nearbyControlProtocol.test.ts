import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { decodeControl, encodeControl, MAX_PLAYERS, NEARBY_WIRE_PROTOCOL_VERSION, validLineupPositions, type Control } from '@/application/multiplayer/controlProtocol'
import { Packet } from '@/application/multiplayer/raceWire'
import { DEFAULT_PLAYER_IDENTITY as identity, TOPPER_ICONS, type TopperIcon } from '@/application/multiplayer/playerIdentity'

function packet(value: unknown): Uint8Array {
  const encoded = new TextEncoder().encode(JSON.stringify(value))
  return new Uint8Array([Packet.Control, ...encoded])
}

const cars = ['blue', 'red', 'green', 'yellow', 'blue', 'red', 'green', 'yellow'] as const
const identities = Array.from({ length: MAX_PLAYERS }, () => identity)
const names = Array.from({ length: MAX_PLAYERS }, (_, i) => `Player ${i + 1}`)
const positions = [7, 0, 6, 1, 5, 2, 4, 3]
const lineup: Control = { type: 'lineup', cars: [...cars], identities, names, positions }

it('round-trips every topper in ready and lineup controls and rejects unknown IDs', () => {
  for (const icon of Object.keys(TOPPER_ICONS) as TopperIcon[]) {
    const selected = { icon, color: 'gold' } as const
    const ready: Control = { type: 'ready', car: 'blue', identity: selected }
    const roster: Control = { ...lineup, identities: identities.map(() => selected) }
    expect(decodeControl(encodeControl(ready))).toEqual(ready)
    expect(decodeControl(encodeControl(roster))).toEqual(roster)
  }
  for (const icon of ['unknown', '__proto__', 'constructor', null]) {
    expect(decodeControl(packet({ type: 'ready', car: 'blue', identity: { icon, color: 'gold' } }))).toBeNull()
    expect(decodeControl(packet({ ...lineup, identities: [{ icon, color: 'gold' }, ...identities.slice(1)] }))).toBeNull()
  }
})

describe('nearby eight-player control protocol', () => {
  it('round-trips an eight-player lobby and validates unique starting positions', () => {
    expect(MAX_PLAYERS).toBe(8)
    expect(NEARBY_WIRE_PROTOCOL_VERSION).toBe(11)
    expect(validLineupPositions(cars, positions)).toBe(true)
    expect(decodeControl(encodeControl(lineup))).toEqual(lineup)
    expect(decodeControl(packet({ ...lineup, positions: [0, 0, 2, 3, 4, 5, 6, 7] }))).toBeNull()
    expect(decodeControl(packet({ ...lineup, positions: [0, 1, 2, 3] }))).toBeNull()
    expect(decodeControl(packet({ ...lineup, identities: [identity] }))).toBeNull()
    expect(decodeControl(packet({ ...lineup, names: [...names.slice(0, 7), '<img>'] }))).toBeNull()
  })

  it('accepts eight maximum-length Unicode player names without silently dropping the lineup', () => {
    const international: Control = {
      type: 'lineup',
      cars: Array.from({ length: MAX_PLAYERS }, () => 'yellow' as const),
      identities: Array.from({ length: MAX_PLAYERS }, () => ({ icon: 'diamond' as const, color: 'violet' as const })),
      positions: [...positions],
      names: Array.from({ length: MAX_PLAYERS }, () => '界'.repeat(24)),
    }
    const bytes = encodeControl(international)
    expect(bytes.length).toBeGreaterThan(900)
    expect(bytes.length).toBeLessThanOrEqual(2048)
    expect(decodeControl(bytes)).toEqual(international)
    expect(() => encodeControl({
      ...international,
      names: Array.from({ length: MAX_PLAYERS }, () => '界'.repeat(100)),
    })).toThrow(RangeError)
  })

  it('supports partially occupied eight-slot rooms and never assigns an absent player a pad', () => {
    const empty = Array.from({ length: MAX_PLAYERS }, (_, index) => index < 2 ? requireFixture(cars[index]) : null)
    const ids = Array.from({ length: MAX_PLAYERS }, (_, index) => index < 2 ? identity : null)
    const places = Array.from({ length: MAX_PLAYERS }, (_, index) => index < 2 ? index : null)
    const msg: Control = { type: 'lineup', cars: empty, identities: ids, positions: places }
    expect(decodeControl(encodeControl(msg))).toEqual(msg)
    expect(decodeControl(packet({ ...msg, positions: [0, 1, 2, null, null, null, null, null] }))).toBeNull()
  })

  it('exchanges control variants, validates slot bounds and keeps old versions explicitly decodable', () => {
    const msgs: Control[] = [
      { type: 'prepare', slot: 7, laps: 2, lighting: 'night', weather: 'snowstorm', hostCar: 'yellow', protocolVersion: 3 },
      { type: 'ready', car: 'green', identity, protocolVersion: 3, name: 'Racer 8' },
      { type: 'ready', car: 'red', identity, protocolVersion: 4, accepted: false, choice: 2, round: 9 },
      { type: 'lobby', round: 9, revision: 2, players: [{ slot: 0, car: 'blue', name: null, accepted: true, choice: 1 }, { slot: 1, car: null, name: null, accepted: false, choice: 0 }] },
      { type: 'clock-probe', round: 9, probe: 4 },
      { type: 'clock-reply', round: 9, probe: 4, receivedAt: 100, sentAt: 101 },
      { type: 'ranking', round: 9, sequence: 42, order: [1, 0, 7] },
      { type: 'armed', round: 9 },
      { type: 'start', round: 9 },
      { type: 'start-ready', round: 9 },
      { type: 'start-commit', hostStartsAt: 4000, round: 9 },
      { type: 'start-ack', hostStartsAt: 4000, round: 9 },
      { type: 'finish', slot: 7, time: 43.2, round: 9 },
      { type: 'left', slot: 7, round: 9 },
      { type: 'share-offer' }, { type: 'share-ready' }, { type: 'share-result', status: 'saved' },
    ]
    for (const msg of msgs) expect(decodeControl(encodeControl(msg))).toEqual(msg)
    expect(decodeControl(packet({ type: 'prepare', slot: 1, laps: 2, lighting: 'day', weather: 'clear' }))).toMatchObject({ type: 'prepare', slot: 1 })
    expect(decodeControl(packet({ type: 'ready', car: 'blue', identity }))).toMatchObject({ type: 'ready' })
    for (const slot of [-1, 0, 8]) expect(decodeControl(packet({ type: 'prepare', slot, laps: 2, lighting: 'day', weather: 'clear' }))).toBeNull()
    expect(decodeControl(packet({ type: 'prepare', slot: 1, laps: 2, lighting: 'day', weather: 'hail' }))).toBeNull()
    expect(decodeControl(packet({ type: 'prepare', slot: 1, laps: 2, lighting: 'day', weather: 'clear', hostCar: 'invalid' }))).toBeNull()
    expect(decodeControl(packet({ type: 'finish', slot: 8, time: 30 }))).toBeNull()
    expect(decodeControl(packet({ type: 'left', slot: 8 }))).toBeNull()
    expect(decodeControl(packet({ type: 'ranking', round: 9, sequence: 1, order: [0, 0] }))).toBeNull()
    expect(decodeControl(packet({ type: 'clock-reply', round: 9, probe: 4, receivedAt: 100, sentAt: 99 }))).toBeNull()
    expect(decodeControl(packet({ type: 'start', cars: [...cars], delay: 4000, readyAge: 0, round: 9 }))).toBeNull()
    expect(decodeControl(packet({ type: 'start', cars: [...cars], hostStartsAt: 4000, round: 9 }))).toBeNull()
    expect(decodeControl(packet({ type: 'start-ready' }))).toBeNull()
    expect(decodeControl(packet({ type: 'start-commit', hostStartsAt: -1, round: 9 }))).toBeNull()
    expect(decodeControl(packet({ type: 'start-ack', hostStartsAt: 4000 }))).toBeNull()
    for (const bad of [0, 256, '3', 1.5, null]) {
      expect(decodeControl(packet({ type: 'prepare', slot: 1, laps: 2, lighting: 'day', weather: 'clear', protocolVersion: bad }))).toBeNull()
    }
  })

  it('accepts ten-lap preparations and rejects out-of-range race lengths', () => {
    const prepare = { type: 'prepare', slot: 1, lighting: 'day', weather: 'thunderstorm', laps: 10 } as const
    expect(decodeControl(encodeControl(prepare))).toEqual(prepare)
    for (const laps of [0, 11, 2.5, '10', null]) {
      expect(decodeControl(packet({ ...prepare, laps }))).toBeNull()
    }
  })

  it('rejects malformed and oversize control messages before parsing or staging', () => {
    expect(decodeControl(new Uint8Array())).toBeNull()
    expect(decodeControl(new Uint8Array([Packet.Control]))).toBeNull()
    expect(decodeControl(new Uint8Array([Packet.Pose, 123]))).toBeNull()
    expect(decodeControl(packet({ type: 'unknown' }))).toBeNull()
    expect(decodeControl(packet({ type: 'ready', car: 'red', identity, accepted: true, choice: -1 }))).toBeNull()
    expect(decodeControl(packet({ type: 'lobby', round: 0, revision: 1, players: [{ slot: 0, car: null, name: null, accepted: true, choice: 0 }] }))).toBeNull()
    expect(decodeControl(packet(null))).toBeNull()
    expect(decodeControl(new Uint8Array(4097))).toBeNull()
    expect(() => encodeControl({ type: 'ready', car: 'red', identity, name: '界'.repeat(1400) })).toThrow(/wire limit/)
  })
})

it('validates optional equipped paint on ready and per occupied lineup slot without changing protocol 6', () => {
  const ready: Control = { type: 'ready', car: 'blue', identity, paint: 'silver' }
  expect(decodeControl(encodeControl(ready))).toEqual(ready)
  expect(decodeControl(packet({ ...ready, paint: 'untrusted-texture' }))).toBeNull()
  const painted: Control = { ...lineup, paints: ['cyan', 'gold', 'lime', 'black', 'silver', 'rose', 'teal', 'factory'] }
  expect(decodeControl(encodeControl(painted))).toEqual(painted)
  expect(decodeControl(packet({ ...painted, paints: ['cyan'] }))).toBeNull()
  expect(decodeControl(packet({ ...painted, paints: ['cyan', 'gold', 'lime', 'black', 'silver', 'rose', 'teal', null] }))).toBeNull()
  expect(decodeControl(encodeControl(lineup))).toEqual(lineup)
})

it('validates cosmetic skin and independent neon color for ready and each lineup slot', () => {
  const ready: Control = { type: 'ready', car: 'yellow', identity, skin: 'yellow:vintage', neonColor: 'cyan' }
  expect(decodeControl(encodeControl(ready))).toEqual(ready)
  expect(decodeControl(packet({ ...ready, skin: 'unregistered:skin' }))).toBeNull()
  expect(decodeControl(packet({ ...ready, car: 'blue' }))).toBeNull()
  expect(decodeControl(packet({ ...ready, neonColor: 'untrusted-glow' }))).toBeNull()

  const skins = Array.from({ length: MAX_PLAYERS }, (_, index) => index === 3 ? 'yellow:vintage' as const : null)
  const neonColors = Array.from({ length: MAX_PLAYERS }, (_, index) => index === 0 ? 'magenta' as const : null)
  const appearance: Control = { ...lineup, skins, neonColors }
  expect(decodeControl(encodeControl(appearance))).toEqual(appearance)
  expect(decodeControl(packet({ ...appearance, skins: [null] }))).toBeNull()
  expect(decodeControl(packet({ ...appearance, skins: [null, null, null, null, null, null, 'yellow:vintage', null] }))).toBeNull()
  expect(decodeControl(packet({ ...appearance, neonColors: ['unknown'] }))).toBeNull()
})

it('validates bounded post-race reaction IDs, sender slots and sequences', () => {
  const reaction: Control = { type: 'reaction', slot: 7, round: 2, sequence: 1, reaction: 'skull' }
  expect(decodeControl(encodeControl(reaction))).toEqual(reaction)
  for (const id of ['cool', 'taunt'] as const) {
    const addedReaction: Control = { ...reaction, reaction: id }
    expect(decodeControl(encodeControl(addedReaction))).toEqual(addedReaction)
  }
  for (const invalid of [{ reaction: 'custom' }, { slot: 8 }, { round: undefined }, { sequence: 0 }, { sequence: 65536 }, { text: 'not a preset' }, { sender: 'spoofed' }]) {
    expect(decodeControl(packet({ ...reaction, ...invalid }))).toBeNull()
  }
})

it('bounds reliable Drift results and rejects a score on a DNF', () => {
  const finish = { type: 'finish', round: 1, slot: 2, time: 5, driftPoints: 0 } satisfies Control
  expect(decodeControl(encodeControl(finish))).toEqual(finish)
  for (const driftPoints of [-1, 0.5, 90_001, '20', null]) {
    expect(decodeControl(packet({ ...finish, driftPoints }))).toBeNull()
  }
  expect(decodeControl(packet({ ...finish, time: null }))).toBeNull()
})
