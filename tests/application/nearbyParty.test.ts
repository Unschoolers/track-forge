// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeControl, encodeControl, type Control } from '@/application/multiplayer/controlProtocol'
import { HORN_COOLDOWN_MS } from '@/application/multiplayer/nearbyParty'
import { NearbyRace, type NearbyStart } from '@/application/multiplayer/nearbyRace'
import { Packet } from '@/application/multiplayer/raceWire'
import { EMPTY_PARTY_PAINT } from '@/domain/party/paint'
import { initialParty, type PartyMode, type PartyState } from '@/domain/party/rules'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { nearbyCar, nearbyTrack } from '../fixtures/nearbyRace'
import { requireFixture } from '../fixtures/requireFixture'
import { hostRaceRoom, joinWaitingGuests, readyEveryone } from '../fixtures/scenarioNearby'
import { waitForUpdate } from '../fixtures/waitForUpdate'

const active: NearbyRace[] = []

afterEach(() => {
  for (const room of active.splice(0)) room.destroy()
  vi.useRealTimers()
})

async function startRound(host: NearbyRace, guests: NearbyRace[]) {
  await readyEveryone(host, guests)
  const rooms = [host, ...guests]
  await waitForUpdate(() => expect(rooms.every(room => room.snapshot().phase === 'staging')).toBe(true))
  for (const room of rooms) room.sceneReady()
  await waitForUpdate(() => expect(rooms.every(room => room.snapshot().phase === 'racing')).toBe(true))
}

async function play(mode: PartyMode | 'race', count = 2, network = new NearbyNetwork()) {
  let now = 1000
  const starts: NearbyStart[] = []
  const room = (name: string) => {
    const racer = new NearbyRace(network.endpoint(name), () => true, () => now)
    active.push(racer)
    racer.onStart(event => starts.push(event))
    return racer
  }
  const host = room('host')
  const guests = Array.from({ length: count - 1 }, (_, index) => room(`guest${index + 1}`))
  if (mode === 'race') await hostRaceRoom(host)
  else {
    host.hostParty(mode, 'blue')
    await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
    expect(host.setLaps(2)).toBe(false)
    expect(host.setLighting('night')).toBe(true)
    expect(host.setWeather('thunderstorm')).toBe(true)
  }
  await joinWaitingGuests(guests)
  await startRound(host, guests)
  expect(host.party.sendHorn()).toBe(false)
  now += 5_000
  return { host, guests, guest: requireFixture(guests[0]), starts, network, advance: (ms: number) => { now += ms } }
}

const setup = { mode: 'hide', seed: 0, players: 2 } as const
const prepare: Control = { type: 'prepare', slot: 1, party: setup, protocolVersion: 13, round: 0, laps: 1, lighting: 'day', weather: 'clear' }
const horn: Control = { type: 'horn', slot: 1, sequence: 1, round: 0 }
const paint: Control = { type: 'party-paint', slot: 1, sequence: 1, round: 0, data: EMPTY_PARTY_PAINT }
const state: Control = { type: 'party-state', slot: 0, sequence: 1, round: 0, state: initialParty(setup, [0, 1]) }

function packet(value: unknown) {
  return new Uint8Array([Packet.Control, ...new TextEncoder().encode(JSON.stringify(value))])
}

function final(current: PartyState): PartyState {
  return { ...current, phase: 'finished', remaining: 0, fuse: 0, carrier: -1 }
}

describe('Nearby Party', () => {
  it('checks mode, generator settings, event bounds, snapshots and control sizes before staging', () => {
    for (const value of [prepare, horn, paint, state]) {
      const bytes = encodeControl(value)
      expect(bytes.length).toBeLessThanOrEqual(4096)
      expect(decodeControl(bytes)).toEqual(value)
    }
    for (const update of [{ players: 9 }, { players: 1 }, { players: 2.1 }, { mode: 'custom' }, { seed: -1 }, { seed: 2 ** 32 }]) {
      expect(decodeControl(packet({ ...prepare, party: { ...setup, ...update } }))).toBeNull()
    }
    for (const update of [{ protocolVersion: 12 }, { party: undefined }, { round: undefined }, { cupTotal: 1, cupIndex: 0 }, { laps: 2 }]) {
      expect(decodeControl(packet({ ...prepare, ...update }))).toBeNull()
    }
    for (const invalid of [{ ...horn, sequence: 0 }, { ...horn, slot: 8 }, { ...horn, extra: 1 }, { ...paint, data: 'bad' },
      { ...paint, round: undefined }, { ...state, slot: 1 }, { ...state, state: { ...state.state, remaining: -1 } }]) {
      expect(decodeControl(packet(invalid))).toBeNull()
    }
  })

  it.each(['hide', 'potato'] as const)('generates identical %s arenas per roster without shipping tracks, including rematch', async mode => {
    const { host, guest, guests, starts, network, advance } = await play(mode, 8)
    const original = requireFixture(starts[0])
    expect(starts).toHaveLength(8)
    expect(new Set(starts.map(start => start.gridSlot)).size).toBe(8)
    expect(original.party).toMatchObject({ mode, players: 8 })
    for (const start of starts) {
      expect(start.party).toEqual(original.party)
      expect(start.track).toEqual(original.track)
      expect(start).toMatchObject({ weather: 'thunderstorm', lighting: 'night', laps: 1 })
    }
    expect(network.packets.some(item => item.bytes[0] === Packet.Track)).toBe(false)
    host.finish(5)
    guest.finish(10)
    expect(host.snapshot().canRematch).toBe(false)
    expect(host.standings().every(item => item.time === undefined)).toBe(true)
    const latest = requireFixture(host.party.latest)
    host.party.sendState(final(latest))
    await waitForUpdate(() => expect(host.snapshot().canRematch).toBe(true))
    expect(host.selectNextTrack(nearbyTrack)).toBe(false)
    for (const room of guests) expect(room.party.finished).toBe(true)
    await startRound(host, guests)
    advance(5000)
    expect(starts).toHaveLength(16)
    expect(guest.party.finished).toBe(false)
    expect(guest.party.latest).toEqual(host.party.latest)
    expect(guest.snapshot().party?.seed).not.toBe(original.party?.seed)
    await network.endpoint('host').send(['guest1'], encodeControl({ ...state, state: final(latest) }))
    expect(guest.party.finished).toBe(false)
    expect(host.snapshot().canRematch).toBe(false)
  })

  it.each(['race', 'hide', 'potato'] as const)('relays %s horns once across peers with independent cooldowns and no echoes', async mode => {
    const { host, guests, guest, advance, network } = await play(mode, 3)
    const heard = [host, ...guests].map(room => {
      const listener = vi.fn()
      room.party.onHorn(listener)
      return listener
    })
    expect(guest.party.sendHorn()).toBe(true)
    expect(guest.party.sendHorn()).toBe(false)
    await waitForUpdate(() => expect(heard.map(fn => fn.mock.calls)).toEqual([[[1]], [[1]], [[1]]]))
    advance(HORN_COOLDOWN_MS)
    await network.endpoint('guest1').send(['host'], encodeControl({ ...horn, sequence: 5, slot: 2 }))
    await network.endpoint('guest1').send(['host'], encodeControl(horn))
    expect(guest.party.sendHorn()).toBe(true)
    await waitForUpdate(() => expect(heard.map(fn => fn.mock.calls.length)).toEqual([2, 2, 2]))
    expect(host.party.sendHorn()).toBe(true)
    await waitForUpdate(() => expect(heard.map(fn => fn.mock.lastCall)).toEqual([[0], [0], [0]]))
  })

  it('uses measured, fresh peer positions and drops disconnected peers immediately', async () => {
    const { host, guest, advance } = await play('hide')
    guest.update(nearbyCar('red', 12))
    await waitForUpdate(() => expect(host.partyPose(1)).toMatchObject({ x: 12, car: 'red' }))
    expect(host.partyCar(1)).toBe('red')
    advance(401)
    expect(host.partyPose(1)).toBeUndefined()
    guest.update(nearbyCar('red', 50))
    await waitForUpdate(() => expect(host.partyPose(1)?.x).toBe(50))
    guest.close()
    await waitForUpdate(() => expect(host.partySlots()).toEqual([0]))
    expect(host.partyPose(1)).toBeUndefined()
  })

  it('coalesces rapid guest paint to the latest full body, and refuses paint after a tag', async () => {
    const { host, guests, advance } = await play('hide', 3)
    const initial = requireFixture(host.party.latest)
    const painter = requireFixture(guests.find(room => !initial.seekers.includes(room.localSlot())))
    const observer = requireFixture(guests.find(room => room !== painter))
    const painted = vi.fn()
    const relayed = vi.fn()
    host.party.onPaint(painted)
    observer.party.onPaint(relayed)
    vi.useFakeTimers()
    const last = `${EMPTY_PARTY_PAINT.slice(0, -1)}B`
    painter.party.sendPaint(EMPTY_PARTY_PAINT)
    painter.party.sendPaint(`${EMPTY_PARTY_PAINT.slice(0, -1)}C`)
    painter.party.sendPaint(last)
    await vi.advanceTimersByTimeAsync(0)
    expect(painted).toHaveBeenCalledExactlyOnceWith(painter.localSlot(), EMPTY_PARTY_PAINT)
    advance(125)
    await vi.advanceTimersByTimeAsync(125)
    expect(painted).toHaveBeenCalledTimes(2)
    expect(relayed).toHaveBeenLastCalledWith(painter.localSlot(), last)
    host.party.sendState({ ...initial, phase: 'hunt', seekers: [...initial.seekers, painter.localSlot()] })
    await vi.advanceTimersByTimeAsync(0)
    painter.party.sendPaint(EMPTY_PARTY_PAINT)
    await vi.advanceTimersByTimeAsync(250)
    expect(painted).toHaveBeenCalledTimes(2)
  })

  it('accepts only fresh, host-issued state and keeps omitted drivers watching through the final', async () => {
    const { host, guest, network } = await play('hide', 3)
    const initial = requireFixture(host.party.latest)
    const next = { ...initial, slots: [0, 2], seekers: [0], phase: 'hunt' as const }
    await network.endpoint('guest1').send(['host'], encodeControl({ ...state, state: final(initial) }))
    expect(host.party.finished).toBe(false)
    guest.party.sendState(final(initial))
    expect(guest.party.finished).toBe(false)
    host.party.sendState(next)
    await waitForUpdate(() => expect(guest.party.latest).toEqual(next))
    expect(guest.party.sendHorn()).toBe(false)
    await network.endpoint('host').send(['guest1'], encodeControl({ ...state, state: final(next) }))
    await network.endpoint('host').send(['guest1'], encodeControl({ ...state, sequence: 2, state: initial }))
    expect(guest.party.latest).toEqual(next)
    host.party.sendState(final(next))
    await waitForUpdate(() => expect(guest.party.finished).toBe(true))
  })

  it('continues delivering clocks across a hung optional horn without overwriting terminal delivery', async () => {
    const network = new NearbyNetwork(undefined, async (_id, _to, bytes) => {
      if (decodeControl(bytes)?.type === 'horn') await new Promise<void>(() => undefined)
    })
    const { host, guest } = await play('potato', 2, network)
    vi.useFakeTimers()
    host.party.sendHorn()
    const latest = requireFixture(host.party.latest)
    host.party.sendState({ ...latest, remaining: 89 })
    host.party.sendState({ ...latest, remaining: 88 })
    await vi.advanceTimersByTimeAsync(499)
    expect(guest.party.latest?.remaining).toBe(90)
    await vi.advanceTimersByTimeAsync(1)
    expect(guest.party.latest?.remaining).toBe(88)
    host.party.sendState(final(latest))
    await vi.advanceTimersByTimeAsync(0)
    expect(guest.party.finished).toBe(true)
    expect(host.snapshot().canRematch).toBe(true)
  })

  it('retries terminal state before allowing a rematch', async () => {
    let attempts = 0
    const network = new NearbyNetwork(undefined, async (_id, _to, bytes) => {
      const message = decodeControl(bytes)
      if (message?.type === 'party-state' && message.state.phase === 'finished' && ++attempts === 1) throw new Error('busy')
    })
    const { host, guest } = await play('potato', 2, network)
    vi.useFakeTimers()
    host.party.sendState(final(requireFixture(host.party.latest)))
    await vi.advanceTimersByTimeAsync(249)
    expect(host.snapshot().canRematch).toBe(false)
    expect(guest.party.finished).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(attempts).toBe(2)
    expect(guest.party.finished).toBe(true)
    expect(host.snapshot().canRematch).toBe(true)
  })

  it('times out after ten seconds without an accepted host snapshot', async () => {
    const { host, guest } = await play('hide')
    vi.useFakeTimers()
    host.party.sendState(requireFixture(host.party.latest))
    await vi.advanceTimersByTimeAsync(9999)
    expect(guest.snapshot().phase).toBe('racing')
    await vi.advanceTimersByTimeAsync(1)
    expect(guest.snapshot()).toMatchObject({ phase: 'idle', error: expect.stringContaining('host stopped') })
  })

  it.each([true, false])('makes a host departure visible while preserving completed results (finished: %s)', async finished => {
    const { host, guest } = await play('hide')
    if (finished) {
      host.party.sendState(final(requireFixture(host.party.latest)))
      await waitForUpdate(() => expect(guest.party.finished).toBe(true))
    }
    host.close()
    await waitForUpdate(() => expect(guest.snapshot()).toMatchObject({
      phase: finished ? 'racing' : 'idle', error: 'The host left the nearby room.',
    }))
    expect(guest.party.finished).toBe(finished)
  })
})
