import { describe, expect, it, vi } from 'vitest'
import type { PartyControl } from '@/application/multiplayer/controlProtocol'
import { NearbyParty } from '@/application/multiplayer/nearbyParty'
import type { NearbyVehiclePose } from '@/application/multiplayer/nearbyPoseSync'
import { PartyRound } from '@/application/party/partyRound'
import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { createPartyArena } from '@/domain/party/arena'
import { PaintGrid } from '@/domain/party/paint'
import type { PartySetup, PartyState } from '@/domain/party/rules'
import { gridPositionsForPlayer } from '@/domain/race/startGrid'
import { createScenarioRace } from '../fixtures/scenarioRaceSession'
import { requireFixture } from '../fixtures/requireFixture'

const gas = { steering: 0, throttle: 1, braking: false }
const coast = { ...gas, throttle: 0 }
const reverse = { ...coast, braking: true }
const hide = { mode: 'hide', seed: 0, players: 3, hideSeconds: 30 } as const
const potato = { mode: 'potato', seed: 0, players: 3 } as const

function sessionFixture(setup: PartySetup, local = 0) {
  let seconds = 0
  let epoch = 0
  let slots = Array.from({ length: setup.players }, (_, id) => id)
  const monotonicNow = () => seconds * 1000
  const synchronizedElapsed = () => seconds
  const poses = new Map<number, NearbyVehiclePose>()
  const messages: PartyControl[] = []
  const party = new NearbyParty({
    round: () => epoch, slot: () => local, host: () => local === 0, now: monotonicNow,
    active: slot => slots.includes(slot), send: message => messages.push(message),
  })
  const room = {
    party, localSlot: () => local, partySlots: () => slots, partyPose: (slot: number) => poses.get(slot),
    partyComplete: vi.fn(), synchronizedElapsed,
  }
  const nearby = {
    synchronizedElapsed, update: vi.fn(), recovered: vi.fn(), finish: vi.fn(), captureFinalFrame: vi.fn(),
    remotePoses: () => [...poses.values()],
  }
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghosts = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const session = createScenarioRace(scores, { nearby, ghostStore: ghosts, monotonicNow, drivingTicks })

  function stage(next: PartySetup, grid = local) {
    seconds = 0
    epoch++
    party.reset()
    party.begin(next, slots)
    const round = new PartyRound(room, next, grid)
    const { track } = createPartyArena(next.seed, next.players)
    session.start(track, {
      party: round, car: 'blue', laps: 1, difficulty: 'normal', mode: 'nearby', gridPositions: gridPositionsForPlayer(grid),
    })
    return round
  }
  function pose(slot: number, { x, y }: Vector2) {
    poses.set(slot, { slot, x, y, t: seconds, angle: 0, car: 'red', z: 0, structureRunId: null })
  }
  const player = () => requireFixture(session.snapshot().state?.vehicles[0])
  function at(elapsed: number, input = coast) {
    seconds = elapsed
    session.advance(.05, input)
    return player()
  }
  function assertTransientFinish() {
    expect(session.snapshot().result).toMatchObject({
      practiceOnly: true, mode: 'nearby', outcome: 'finished', playerTime: null, newRecord: false, highScores: [],
    })
    expect(room.partyComplete).toHaveBeenCalledOnce()
    expect(nearby.finish).not.toHaveBeenCalled()
    expect(nearby.captureFinalFrame).not.toHaveBeenCalled()
    expect(scores.record).not.toHaveBeenCalled()
    expect(ghosts.load).not.toHaveBeenCalled()
    expect(ghosts.record).not.toHaveBeenCalled()
    expect(drivingTicks).not.toHaveBeenCalled()
    expect(session.proofCaptureResult()).toBeNull()
  }
  const round = stage(setup)
  const disconnect = (id: number) => { slots = slots.filter(slot => slot !== id) }
  const loseSignal = (slot: number) => poses.delete(slot)
  const fromHost = (state: PartyState, sequence = 1) => party.receive({
    type: 'party-state', slot: 0, round: epoch, sequence, state,
  }, 'host', true, undefined)
  return { round, session, nearby, party, messages, stage, pose, loseSignal, player, at, disconnect, assertTransientFinish, fromHost }
}

describe('PartyRound in a live race session', () => {
  it.each([2, 3, 4, 5, 6, 7, 8])('stages %i players and drives the assigned pad only after GO', players => {
    const { session, player, round, at, nearby } = sessionFixture({ players, mode: 'potato', seed: 17 }, players - 1)
    const spawn = requireFixture(round.layout.spawns[players - 1])
    session.advance(.1, gas)
    expect(player()).toMatchObject({ ...spawn, speed: 0 })
    expect(session.snapshot().state?.vehicles).toHaveLength(1)
    expect(nearby.update).not.toHaveBeenCalled()
    session.scheduleNearbyStart(0)
    at(.05, gas)
    at(.1, gas)
    expect(distance(spawn, player())).toBeGreaterThan(0)
    expect(nearby.update).toHaveBeenCalled()
    session.resetPlayer()
    expect(nearby.recovered).not.toHaveBeenCalled()
    session.destroy()
  })

  it('keeps the seeker blind and parked, allows an instant tap on first contact and ends exactly once', () => {
    const { session, player, round, pose, at, assertTransientFinish, messages } = sessionFixture(hide)
    const spawn = player()
    pose(1, spawn)
    pose(2, { x: 0, y: 0 })
    session.scheduleNearbyStart(0)
    expect(at(29, gas)).toMatchObject({ x: spawn.x, y: spawn.y, speed: 0 })
    expect(session.nearbyGhosts()).toEqual([])
    expect(round.canPaint).toBe(false)
    expect(round.state.seekers).toEqual([0])
    expect(round.tap(1, spawn)).toBe(false)
    at(30, gas)
    expect(round.state.seekers).toEqual([0])
    expect(round.tap(1, spawn)).toBe(true)
    at(30.1)
    expect(round.state.seekers).toEqual([0, 1])
    expect(session.nearbyGhosts()).toHaveLength(2)
    expect(round.tap(2, { x: 0, y: 0 })).toBe(true)
    at(31)
    expect(round.state.phase).toBe('finished')
    expect(round.state.reveal).toBeUndefined()
    expect(messages.filter(m => m.type === 'party-state' && m.state.phase === 'finished')).toHaveLength(1)
    at(33)
    assertTransientFinish()
    session.destroy()
  })

  it('confirms a guest seeker’s uninterrupted overlap only on the host and ends once', () => {
    const setup = { ...hide, players: 2, seed: 1 }
    const host = sessionFixture(setup)
    const guest = sessionFixture(setup, 1)
    host.session.scheduleNearbyStart(0)
    guest.session.scheduleNearbyStart(0)
    for (const t of [30, 30.25, 30.5, 30.75, 30.999]) {
      host.pose(1, host.player())
      host.at(t)
      expect(host.round.state.seekers).toEqual([1])
      expect(host.round.state.reveal).toBeUndefined()
    }
    host.at(31)
    for (const message of host.messages) guest.party.receive(message, 'host', true, undefined)
    guest.at(31)
    expect(guest.round.state).toEqual(host.round.state)
    expect(guest.round.points).toBe(15)
    expect(host.round.seeker).toBe(true)
    host.assertTransientFinish()
    guest.assertTransientFinish()
    host.session.destroy()
    guest.session.destroy()
  })

  it('keeps a measured hider at a generated zone center valid and confirms the winning tap', () => {
    const setup = { mode: 'hide', seed: 0, players: 2, hideSeconds: 30 } as const
    const { round, session, pose, at, player, assertTransientFinish } = sessionFixture(setup)
    const arena = createPartyArena(setup.seed, setup.players)
    const zone = requireFixture(arena.islands[0])
    const zoneCenter = { x: (zone.left + zone.right) / 2, y: (zone.top + zone.bottom) / 2 }
    const roundZone = requireFixture(round.layout.islands[0])

    expect(roundZone).toEqual(zone)
    pose(1, zoneCenter)
    session.scheduleNearbyStart(0)
    at(30)

    expect(round.state.slots).toEqual([0, 1])
    expect(round.state.seekers).toEqual([0])
    expect(round.tap(1, zoneCenter)).toBe(true)
    at(30.05)

    expect(round.state).toMatchObject({ phase: 'finished', slots: [0, 1], seekers: [0, 1] })
    expect(round.points).toBe(15)
    expect(session.snapshot().result?.outcome).toBe('finished')
    expect(player().finishedAt).toBeDefined()
    assertTransientFinish()
    session.destroy()
  })

  it('waits for the host to confirm a guest seeker tap before recruiting the painted driver', () => {
    const setup = { ...hide, hideSeconds: 90, seed: 1 } as const
    const host = sessionFixture(setup)
    const guest = sessionFixture(setup, 1)
    host.session.scheduleNearbyStart(0)
    guest.session.scheduleNearbyStart(0)
    host.pose(1, guest.player())
    host.pose(2, { x: 0, y: 0 })
    const target = host.player()
    host.at(89)
    expect(guest.round.tap(0, target)).toBe(false)
    host.at(90)
    for (const message of host.messages.splice(0)) guest.party.receive(message, 'host', true, undefined)
    guest.at(90)
    expect(guest.round.tap(0, target)).toBe(true)
    expect(guest.round.points).toBe(0)
    for (const message of guest.messages) host.party.receive(message, 'guest', false, 1)
    host.at(90.05)
    expect(host.round.canPaint).toBe(false)
    expect(host.round.canSeek).toBe(true)
    for (const message of host.messages) guest.party.receive(message, 'host', true, undefined)
    expect(guest.round.state).toEqual(host.round.state)
    expect(guest.round.points).toBe(15)
    expect(guest.round.tap(0, target)).toBe(false)
    host.session.destroy()
    guest.session.destroy()
  })

  it('releases the car from paint mode, reverses with a held brake and clears transient state on a new round', () => {
    const { session, round, at, stage, player, party } = sessionFixture(hide, 1)
    const spawn = player()
    const heard = vi.fn()
    const unsubscribe = party.onHorn(heard)
    session.scheduleNearbyStart(0)
    round.painting = true
    round.sample = vi.fn()
    const art = new PaintGrid()
    art.cells.fill(art.color('#aabbcc'))
    round.sendPaint(art.encode())
    expect(round.paints.get(1)).toBe(art.encode())
    expect(party.sendHorn()).toBe(true)
    expect(at(.2, gas).speed).toBe(0)
    round.painting = false
    round.parked = true
    expect(at(1, gas).speed).toBe(0)
    round.parked = false
    for (let i = 1; i <= 10; i++) at(1 + i * .05, reverse)
    expect(Math.hypot(player().x, player().y)).toBeGreaterThan(Math.hypot(spawn.x, spawn.y))
    const second = stage(potato)
    expect(round.sample).toBeUndefined()
    expect(round.paints.size).toBe(0)
    expect(heard.mock.calls).toEqual([[1]])
    expect(second.canPaint).toBe(false)
    expect(party.sendHorn()).toBe(true)
    expect(heard.mock.calls).toEqual([[1], [1]])
    expect(second.paints.size).toBe(0)
    unsubscribe()
    session.destroy()
  })

  it('sends only the last valid surviving position to guests, only at timeout', () => {
    const host = sessionFixture(hide)
    const guest = sessionFixture(hide, 2)
    host.session.scheduleNearbyStart(0)
    guest.session.scheduleNearbyStart(0)
    host.pose(1, host.player())
    host.pose(2, { x: 0, y: 0 })
    host.at(30)
    expect(host.round.tap(1, host.player())).toBe(true)
    host.at(104)
    expect(host.messages.every(m => m.type !== 'party-state' || !m.state.reveal)).toBe(true)
    host.loseSignal(2)
    host.at(105)
    expect(host.round.state.reveal).toEqual([{ slot: 2, x: 0, y: 0 }])
    for (const message of host.messages) guest.party.receive(message, 'host', true, undefined)
    guest.at(105)
    expect(guest.round.state).toEqual(host.round.state)
    expect(guest.round.points).toBe(20)
    expect(guest.round.place).toBe(1)
    host.assertTransientFinish()
    guest.assertTransientFinish()
    host.session.destroy()
    guest.session.destroy()
  })

  it('scores parking without a horn bonus for the host and locks paint on conversion', () => {
    const { round, party, at, player, pose, session } = sessionFixture({ ...hide, seed: 1 })
    const local = player()
    pose(1, { x: local.x + 80, y: local.y })
    pose(2, { x: 0, y: 0 })
    round.parked = true
    session.scheduleNearbyStart(0)
    for (let t = 30; t <= 31; t += .25) at(t)
    expect(round.points).toBe(2)
    expect(party.sendHorn()).toBe(true)
    at(31.1)
    expect(round.points).toBe(2)
    expect(round.tap(1, local)).toBe(false)
    party.receive({ type: 'party-tap', slot: 1, target: 0, x: local.x, y: local.y,
      round: 1, sequence: 1 }, 'guest', false, 1)
    at(31.2)
    expect(round.canPaint).toBe(false)
    expect(round.seeker).toBe(true)
    round.sendPaint(new PaintGrid().encode())
    expect(round.paints.size).toBe(0)
    expect(at(31.3, gas).speed).toBeGreaterThan(0)
    session.destroy()
  })

  it.each(['stale', 'disconnected', 'invalid'] as const)('drops %s drivers from the reveal and scoring roster', reason => {
    const { round, at, pose, loseSignal, session, disconnect } = sessionFixture(hide)
    session.scheduleNearbyStart(0)
    pose(1, { x: 0, y: 0 })
    pose(2, requireFixture(round.layout.spawns[2]))
    at(30)
    if (reason === 'stale') loseSignal(2)
    if (reason === 'disconnected') disconnect(2)
    if (reason === 'invalid') pose(2, { x: Infinity, y: -500 })
    at(32.1)
    expect(round.state.slots).toEqual([0, 1])
    pose(2, { x: 0, y: 0 })
    at(105)
    expect(round.state.reveal).toEqual([{ slot: 1, x: 0, y: 0 }])
    expect(round.state.scores.slice(0, 3)).toEqual([0, 20, 0])
    session.destroy()
  })

  it('denies contacts immediately through a brief signal gap, with startup grace before removal', () => {
    const { round, session, at, player, pose, loseSignal } = sessionFixture(potato)
    session.scheduleNearbyStart(0)
    pose(1, { x: 0, y: 0 })
    at(5)
    expect(round.state.slots).toEqual([0, 1, 2])
    pose(1, player())
    at(5.1)
    expect(round.state.carrier).toBe(1)
    expect(round.state.slots).toEqual([0, 1])
    pose(1, player())
    at(7)
    loseSignal(1)
    at(7.2)
    expect(round.state.carrier).toBe(1)
    expect(round.state.slots).toEqual([0, 1])
    at(9.1)
    expect(round.state.phase).toBe('finished')
    expect(round.state.slots).toEqual([0])
    session.destroy()
  })

  it('refuses driving, honks and painting when the host demotes a stale guest to spectator', () => {
    const { session, round, party, at, fromHost } = sessionFixture(hide, 1)
    session.scheduleNearbyStart(0)
    fromHost({ ...round.state, slots: [0, 2] })
    expect(round.spectating).toBe(true)
    expect(round.canPaint).toBe(false)
    expect(at(1, gas).speed).toBe(0)
    expect(party.sendHorn()).toBe(false)
    fromHost({ ...round.state, remaining: 0, phase: 'finished' }, 2)
    at(2)
    expect(session.snapshot().result?.practiceOnly).toBe(true)
    session.destroy()
  })

  it('runs a complete unranked Hot Potato round without creating a time trial or progression entry', () => {
    const { session, round, pose, at, assertTransientFinish } = sessionFixture(potato)
    session.scheduleNearbyStart(0)
    pose(1, { x: 0, y: 0 })
    pose(2, requireFixture(round.layout.spawns[2]))
    at(.1)
    at(.15)
    at(14)
    expect(round.state).toMatchObject({ blast: 1, carrier: 1, blastSlot: 0 })
    at(90)
    expect(round.state.phase).toBe('finished')
    assertTransientFinish()
    session.destroy()
  })
})
