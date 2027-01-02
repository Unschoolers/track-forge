// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeControl, encodeControl, NEARBY_PARTY_PROTOCOL_VERSION, type Control } from '@/application/multiplayer/controlProtocol'
import { HORN_COOLDOWN_MS } from '@/application/multiplayer/nearbyParty'
import { NearbyRace, type NearbyStart } from '@/application/multiplayer/nearbyRace'
import { Packet } from '@/application/multiplayer/raceWire'
import { EMPTY_PARTY_PAINT } from '@/domain/party/paint'
import { initialParty, type PartyMode, type PartyState } from '@/domain/party/rules'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { nearbyCar, nearbyTrack } from '../fixtures/nearbyRace'
import { requireFixture } from '../fixtures/requireFixture'
import { createNearbyPair, hostRaceRoom, joinWaitingGuests, readyEveryone } from '../fixtures/scenarioNearby'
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
  expect(host.setHideSeconds(90)).toBe(mode === 'hide')
  await joinWaitingGuests(guests)
  expect(requireFixture(guests[0]).setHideSeconds(120)).toBe(false)
  await startRound(host, guests)
  expect(host.party.sendHorn()).toBe(false)
  now += 5_000
  return { host, guests, guest: requireFixture(guests[0]), starts, network, advance: (ms: number) => { now += ms } }
}

const setup = { mode: 'hide', seed: 0, players: 2, hideSeconds: 90, huntSeconds: 'auto' } as const
const potato = { mode: 'potato', seed: setup.seed, players: setup.players, roundSeconds: 90, fuseRange: 'normal' } as const
const prepare: Control = { type: 'prepare', slot: 1, party: setup, protocolVersion: NEARBY_PARTY_PROTOCOL_VERSION, round: 0, laps: 1, lighting: 'day', weather: 'clear' }
const horn: Control = { type: 'horn', slot: 1, sequence: 1, round: 0 }
const paint: Control = { type: 'party-paint', slot: 1, sequence: 1, round: 0, data: EMPTY_PARTY_PAINT }
const tap: Control = { type: 'party-tap', slot: 1, sequence: 1, round: 0, target: 2, x: 2048, y: -2048 }
const state: Control = { type: 'party-state', slot: 0, sequence: 1, round: 0, state: initialParty(setup, [0, 1]) }

function packet(value: unknown) {
  return new Uint8Array([Packet.Control, ...new TextEncoder().encode(JSON.stringify(value))])
}

function final(current: PartyState): PartyState {
  return { ...current, phase: 'finished', remaining: 0, fuse: 0, carrier: -1 }
}

async function beginHunt(host: NearbyRace, guest: NearbyRace, seekers: number[]) {
  const hunt = { ...requireFixture(host.party.latest), phase: 'hunt' as const, seekers }
  host.party.sendState(hunt)
  await waitForUpdate(() => expect(guest.party.latest).toEqual(hunt))
}

describe('Nearby Party', () => {
  it('checks mode, generator settings, event bounds, snapshots and control sizes before staging', () => {
    for (const value of [prepare, horn, paint, tap, state]) {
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

  it('requires precisely the timers offered for each Party mode on the wire', () => {
    const read = (party: unknown) => decodeControl(packet({ ...prepare, party }))
    for (const seconds of [30, 60, 90, 120]) {
      const hide = { ...setup, hideSeconds: seconds, huntSeconds: seconds }
      const hot = { ...potato, roundSeconds: seconds }
      expect(read(hide)).toEqual({ ...prepare, party: hide })
      expect(read(hot)).toEqual({ ...prepare, party: hot })
    }
    for (const fuseRange of ['short', 'normal', 'long']) {
      const party = { ...potato, fuseRange }
      expect(read(party)).toEqual({ ...prepare, party })
    }
    for (const invalid of [undefined, null, 0, 45, 90.5, 121, '90', 'normal']) {
      expect(read({ ...setup, hideSeconds: invalid })).toBeNull()
      expect(read({ ...setup, huntSeconds: invalid })).toBeNull()
      expect(read({ ...potato, roundSeconds: invalid })).toBeNull()
    }
    for (const fuseRange of [undefined, null, 'auto', 30, 'unknown']) expect(read({ ...potato, fuseRange })).toBeNull()
    expect(read({ ...setup, hideSeconds: 'auto' })).toBeNull()
    expect(read({ ...potato, roundSeconds: 'auto' })).toBeNull()
    expect(read({ ...potato, hideSeconds: 90 })).toBeNull()
    expect(read({ ...setup, fuseRange: 'long' })).toBeNull()
    expect(read({ ...setup, mode: 'potato' })).toBeNull()
    expect(read({ ...potato, mode: 'hide' })).toBeNull()
  })

  it('requires matching Party builds and keeps Race and Drift compatible', () => {
    expect(NEARBY_PARTY_PROTOCOL_VERSION).toBe(15)
    for (const protocolVersion of [13, 14]) {
      expect(decodeControl(packet({ ...prepare, protocolVersion }))).toBeNull()
      expect(decodeControl(packet({ ...prepare, party: potato, protocolVersion }))).toBeNull()
    }
    for (const protocolVersion of [11, 12]) {
      expect(decodeControl(packet({ ...prepare, party: undefined, protocolVersion }))).toMatchObject({ protocolVersion })
    }
  })

  it('rejects malformed tap coordinates, slots, sequences and round metadata', () => {
    const patches = [
      { x: -2048.01 }, { y: 2048.01 }, { x: Infinity }, { y: '-1' }, { x: undefined }, { y: null },
      { slot: 8 }, { slot: 1.5 }, { target: 8 }, { target: -1 }, { target: tap.slot }, { target: '2' },
      { round: undefined }, { round: -1 }, { round: 65_536 }, { sequence: 0 }, { sequence: 65_536 }, { extra: true },
    ]
    for (const patch of patches) expect(decodeControl(packet({ ...tap, ...patch }))).toBeNull()
  })

  it.each(['hide', 'potato'] as const)('generates identical %s arenas per roster without shipping tracks, including rematch', async mode => {
    const { host, guest, guests, starts, network, advance } = await play(mode, 8)
    const original = requireFixture(starts[0])
    expect(starts).toHaveLength(8)
    expect(new Set(starts.map(start => start.gridSlot)).size).toBe(8)
    expect(original.party).toMatchObject({ mode, players: 8 })
    expect(original.party?.hideSeconds).toBe(mode === 'hide' ? 90 : undefined)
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
    const next = { ...original.party, seed: guest.snapshot().party?.seed }
    expect(guest.snapshot().party).toEqual(next)
    for (const start of starts.slice(8)) expect(start.party).toEqual(next)
    await network.endpoint('host').send(['guest1'], encodeControl({ ...state, state: final(latest) }))
    expect(guest.party.finished).toBe(false)
    expect(host.snapshot().canRematch).toBe(false)
  })

  it.each([
    ['hide', { hideSeconds: 60, huntSeconds: 'auto' }, 'hideSeconds', 'huntSeconds', 120],
    ['potato', { roundSeconds: 90, fuseRange: 'normal' }, 'roundSeconds', 'fuseRange', 'short'],
  ] as const)('locks %s timers when the host opens the lobby', async (mode, defaults, duration, option, value) => {
    const { host, guest } = createNearbyPair()
    active.push(host, guest)
    host.hostParty(mode, 'blue')
    await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
    expect(host.snapshot().party).toMatchObject(defaults)
    expect(host.setPartyTimer(duration, 45)).toBe(false)
    expect(host.setPartyTimer(option, 'invalid')).toBe(false)
    expect(host.setPartyTimer(mode === 'hide' ? 'fuseRange' : 'huntSeconds', mode === 'hide' ? 'short' : 30)).toBe(false)
    expect(host.snapshot().party).toMatchObject(defaults)
    expect(host.setPartyTimer(duration, 30)).toBe(true)
    expect(host.setPartyTimer(option, value)).toBe(true)
    await joinWaitingGuests([guest])
    host.start()
    await waitForUpdate(() => expect(guest.snapshot().phase).toBe('lobby'))
    expect(host.setPartyTimer(duration, 60)).toBe(false)
    expect(guest.setPartyTimer(duration, 60)).toBe(false)
    expect(guest.snapshot().party).toEqual(host.snapshot().party)
    expect(guest.snapshot().party).toMatchObject({ [duration]: 30, [option]: value })
  })

  it.each([
    ['hide', 'hideSeconds', 'huntSeconds', 30, { hideSeconds: 120, huntSeconds: 30 }],
    ['potato', 'roundSeconds', 'fuseRange', 'long', { roundSeconds: 120, fuseRange: 'long' }],
  ] as const)('lets the host update both %s timers on a rematch', async (mode, duration, option, value, expected) => {
    const { host, guest, guests, starts } = await play(mode, 3)
    expect(host.setPartyTimer(duration, 120)).toBe(false)
    host.party.sendState(final(requireFixture(host.party.latest)))
    await waitForUpdate(() => expect(host.snapshot().canRematch).toBe(true))
    expect(guest.setPartyTimer(duration, 120)).toBe(false)
    expect(host.setPartyTimer(duration, 120)).toBe(true)
    expect(host.setPartyTimer(option, value)).toBe(true)
    await startRound(host, guests)
    expect(starts).toHaveLength(6)
    for (const start of starts.slice(3)) expect(start.party).toMatchObject({ ...expected, players: 3 })
    expect(guest.party.latest?.remaining).toBe(120)
    expect(guest.party.latest).toEqual(host.party.latest)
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
    advance(HORN_COOLDOWN_MS - 1)
    expect(guest.party.sendHorn()).toBe(false)
    advance(1)
    await network.endpoint('guest1').send(['host'], encodeControl({ ...horn, sequence: 5, slot: 2 }))
    await network.endpoint('guest1').send(['host'], encodeControl(horn))
    expect(guest.party.sendHorn()).toBe(true)
    await waitForUpdate(() => expect(heard.map(fn => fn.mock.calls.length)).toEqual([2, 2, 2]))
    expect(host.party.sendHorn()).toBe(true)
    await waitForUpdate(() => expect(heard.map(fn => fn.mock.lastCall)).toEqual([[0], [0], [0]]))
  })

  it('allows jitter on relayed honks without accumulating early time or replaying duplicates', async () => {
    const { host, guests, network, advance } = await play('hide', 3)
    const seeker = requireFixture(guests[1])
    await beginHunt(host, seeker, [2])
    const relayed = vi.fn()
    const heard = vi.fn()
    host.party.onHorn(relayed)
    seeker.party.onHorn(heard)
    const arrive = async (after: number, sequence: number) => {
      advance(after)
      await network.endpoint('guest1').send(['host'], encodeControl({ ...horn, sequence }))
    }

    await arrive(0, 1)
    await waitForUpdate(() => expect(heard).toHaveBeenCalledExactlyOnceWith(1))
    await arrive(1960, 2)
    await waitForUpdate(() => expect(heard).toHaveBeenCalledTimes(2))
    await arrive(1850, 3) // 3810 ms, still 190 ms ahead of schedule
    expect(relayed).toHaveBeenCalledTimes(2)
    await arrive(40, 4) // 3850 ms, at the limit
    await waitForUpdate(() => expect(heard).toHaveBeenCalledTimes(3))
    await arrive(2150, 4)
    expect(relayed).toHaveBeenCalledTimes(3)
    await arrive(0, 5)
    await waitForUpdate(() => expect(heard).toHaveBeenCalledTimes(4))
    expect(relayed).toHaveBeenCalledTimes(4)
  })

  it('publishes host-local taps directly and delivers ordered guest taps only to the host', async () => {
    const { host, guest, guests, network } = await play('hide', 4)
    const seen = vi.fn()
    const guestSeen = vi.fn()
    const stop = host.party.onTap(seen)
    for (const room of guests) room.party.onTap(guestSeen)
    const point = { x: -60.5, y: 40 }
    expect(guest.party.sendTap(2, point)).toBe(false)
    await beginHunt(host, guest, [0, 1])
    expect(host.party.sendTap(1, point)).toBe(false)
    expect(host.party.sendTap(2, { ...point, y: NaN })).toBe(false)
    expect(host.party.sendTap(2, point)).toBe(true)
    expect(seen).toHaveBeenCalledExactlyOnceWith({ ...point, slot: 0, target: 2 })

    expect(guest.party.sendTap(2, point)).toBe(true)
    expect(guest.party.sendTap(3, point)).toBe(true)
    expect(guest.party.sendTap(2, { ...point, y: 42 })).toBe(true)
    expect(guest.party.sendTap(3, { ...point, y: 43 })).toBe(true)
    await waitForUpdate(() => expect(seen.mock.calls).toEqual([
      [{ ...point, slot: 0, target: 2 }], [{ ...point, slot: 1, target: 2 }],
      [{ ...point, slot: 1, target: 2, y: 42 }], [{ ...point, slot: 1, target: 3, y: 43 }],
    ]))
    const packets = network.packets.filter(packet => decodeControl(packet.bytes)?.type === 'party-tap')
    expect(packets.map(({ from, to }) => ({ from, to }))).toEqual(Array(3).fill({ from: 'guest1', to: ['host'] }))
    expect(guestSeen).not.toHaveBeenCalled()
    stop()
    expect(host.party.sendTap(2, point)).toBe(true)
    expect(seen).toHaveBeenCalledTimes(4)
  })

  it('drops out-of-phase, forged, stale, spectator, inactive and non-seeker taps at the host', async () => {
    const { host, guest, guests, network } = await play('hide', 4)
    const seen = vi.fn()
    const guestSeen = vi.fn()
    host.party.onTap(seen)
    const hider = requireFixture(guests[1])
    hider.party.onTap(guestSeen)
    const send = (patch: Partial<typeof tap>, from = 'guest1') => network.endpoint(from).send(['host'], encodeControl({ ...tap, sequence: 9, ...patch }))

    await send({})
    await beginHunt(host, guest, [1])
    host.party.sendState({ ...requireFixture(host.party.latest), slots: [0, 1, 2] })
    await waitForUpdate(() => expect(hider.party.latest?.slots).toEqual([0, 1, 2]))
    expect(hider.party.sendTap(0, tap)).toBe(false)
    await send({}, 'guest2')
    await send({ slot: 2, target: 0 }, 'guest2')
    await send({ target: 3 })
    await send({ round: 1 })
    await network.endpoint('host').send(['guest2'], encodeControl({ ...tap, target: 0 }))
    expect(seen).not.toHaveBeenCalled()
    expect(guestSeen).not.toHaveBeenCalled()

    await send({ sequence: 2 })
    expect(seen).toHaveBeenCalledExactlyOnceWith({ slot: tap.slot, target: tap.target, x: tap.x, y: tap.y })
    await send({ sequence: 2 })
    await send({ sequence: 1 })
    hider.close()
    await waitForUpdate(() => expect(host.partySlots()).toEqual([0, 1, 3]))
    await send({ target: 2 })
    host.party.sendState(final(requireFixture(host.party.latest)))
    await send({ target: 0 })
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('resets tap sequences in a rematch and ignores earlier-round packets', async () => {
    const { host, guest, guests, advance, network } = await play('hide', 3)
    const seen = vi.fn()
    host.party.onTap(seen)
    await beginHunt(host, guest, [1])
    await network.endpoint('guest1').send(['host'], encodeControl({ ...tap, sequence: 5 }))
    expect(seen).toHaveBeenCalledTimes(1)
    host.party.sendState(final(requireFixture(host.party.latest)))
    await waitForUpdate(() => expect(host.snapshot().canRematch).toBe(true))
    await startRound(host, guests)
    advance(5000)
    await beginHunt(host, guest, [1])
    await network.endpoint('guest1').send(['host'], encodeControl({ ...tap, sequence: 6 }))
    expect(seen).toHaveBeenCalledTimes(1)
    expect(guest.party.sendTap(2, { x: 10, y: 20 })).toBe(true)
    await waitForUpdate(() => expect(seen).toHaveBeenCalledTimes(2))
    expect(seen).toHaveBeenLastCalledWith({ slot: 1, target: 2, x: 10, y: 20 })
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
