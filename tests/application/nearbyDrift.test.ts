// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { decodeControl, encodeControl } from '@/application/multiplayer/controlProtocol'
import { DRIFT_PRACTICE } from '@/application/race/driftPractice'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { nearbyCar, nearbyTrack } from '../fixtures/nearbyRace'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { requireFixture } from '../fixtures/requireFixture'

const driftTrack = requireFixture(DRIFT_PRACTICE[0])

async function startPair(host: NearbyRace, guest: NearbyRace): Promise<void> {
  host.host({ track: driftTrack, laps: 3, lighting: 'day', car: 'blue' })
  await vi.waitFor(() => expect(host.snapshot().phase).toBe('hosting'), { interval: 5 })
  guest.scan('red')
  await vi.waitFor(() => expect(guest.snapshot().rooms).toHaveLength(1), { interval: 5 })
  guest.connect('host')
  await vi.waitFor(() => expect(guest.snapshot().phase).toBe('waiting'), { interval: 5 })
  await startRound(host, guest)
}

async function startRound(host: NearbyRace, guest: NearbyRace): Promise<void> {
  host.start()
  await vi.waitFor(() => {
    expect(host.snapshot().phase).toBe('lobby')
    expect(guest.snapshot().phase).toBe('lobby')
  }, { interval: 5 })
  guest.setLobbyReady(true)
  host.setLobbyReady(true)
  await vi.waitFor(() => {
    expect(host.snapshot().phase).toBe('staging')
    expect(guest.snapshot().phase).toBe('staging')
  }, { interval: 5 })
  host.sceneReady()
  guest.sceneReady()
  await vi.waitFor(() => {
    expect(host.snapshot().phase).toBe('racing')
    expect(guest.snapshot().phase).toBe('racing')
  }, { interval: 5 })
}

describe('Nearby drift races', () => {
  it('uses the saved drift rules, rejects lap overrides, and ranks banked points before time', async () => {
    const network = new NearbyNetwork()
    let now = 1000
    const host = new NearbyRace(network.endpoint('host'), () => true, () => now)
    const guest = new NearbyRace(network.endpoint('guest'), () => true, () => now)
    try {
      await startPair(host, guest)
      expect(host.snapshot()).toMatchObject({ laps: driftTrack.drift?.laps, drift: driftTrack.drift })
      expect(host.setLaps(1)).toBe(false)

      const state = createRace({ path: new TrackGeometryService().get(driftTrack).path,
        playerCar: 'blue', difficulty: 'hard', laps: driftTrack.drift?.laps ?? 1 })
      const hostCar = nearbyCar('blue', 0)
      const guestCar = nearbyCar('red', 10)
      now += 5_000
      host.update(hostCar, state, 100)
      guest.update(guestCar, state, 200)
      await vi.waitFor(() => {
        expect(host.livePosition(hostCar, state)?.position).toBe(2)
        expect(guest.livePosition(guestCar, state)?.position).toBe(1)
      }, { interval: 5 })
      guest.finish(20, 240)
      await vi.waitFor(() => expect(host.standings()[0]?.driftPoints).toBe(240), { interval: 5 })
      now += 2_000
      host.update(hostCar, state, 250)
      expect(host.livePosition(hostCar, state)?.position).toBe(1)
      host.finish(22, 300)
      await vi.waitFor(() => {
        expect(host.standings().every(racer => racer.driftPoints !== undefined)).toBe(true)
        expect(guest.standings().every(racer => racer.driftPoints !== undefined)).toBe(true)
      }, { interval: 5 })
      expect(host.standings().map(({ slot, driftPoints }) => [slot, driftPoints])).toEqual(
        guest.standings().map(({ slot, driftPoints }) => [slot, driftPoints]))
      expect(host.standings()[0]).toMatchObject({ slot: host.localSlot(), driftPoints: 300, time: 22 })
    } finally {
      host.destroy()
      guest.destroy()
    }
  })

  it('uses time for equal drift scores and records null finishes as DNF', async () => {
    const network = new NearbyNetwork()
    const host = new NearbyRace(network.endpoint('host'), () => true)
    const guest = new NearbyRace(network.endpoint('guest'), () => true)
    try {
      await startPair(host, guest)
      guest.finish(20, 240)
      host.finish(19, 240)
      await vi.waitFor(() => expect(host.snapshot().canRematch).toBe(true), { interval: 5 })
      expect(host.standings()[0]).toMatchObject({ slot: host.localSlot(), driftPoints: 240, time: 19 })

      await startRound(host, guest)
      guest.finish(null)
      host.finish(21, 0)
      await vi.waitFor(() => expect(host.snapshot().canRematch).toBe(true), { interval: 5 })
      expect(host.standings()[0]).toMatchObject({ local: true, driftPoints: 0 })
      expect(host.standings().find(racer => racer.slot === guest.localSlot())).toMatchObject({
        time: null, left: false,
      })
    } finally {
      host.destroy()
      guest.destroy()
    }
  })

  it.each(['invalid', 'stale', 'forged', 'late', 'missing', 'impossible'] as const)('rejects %s finish results', async mode => {
    let rewrittenFinishes = 0
    const network = new NearbyNetwork((sender, recipient, bytes) => {
      const message = decodeControl(bytes)
      if (sender !== 'guest' || recipient !== 'host' || message?.type !== 'finish') return bytes
      rewrittenFinishes++
      if (mode === 'stale') return encodeControl({ ...message, round: ((message.round ?? 0) + 1) & 0xffff })
      if (mode === 'forged') return encodeControl({ ...message, slot: 0 })
      if (mode === 'late') return encodeControl({ ...message, time: requireFixture(driftTrack.drift).seconds })
      if (mode === 'missing') return encodeControl({ type: 'finish', slot: message.slot, time: message.time, round: 0 })
      return encodeControl({ ...message, driftPoints: mode === 'impossible' ? 7_000 : 999_999 })
    })
    const host = new NearbyRace(network.endpoint('host'), () => true)
    const guest = new NearbyRace(network.endpoint('guest'), () => true)
    try {
      await startPair(host, guest)
      guest.finish(20, 200)
      await vi.waitFor(() => expect(rewrittenFinishes).toBe(1), { interval: 5 })
      expect(host.standings().find(racer => racer.slot === guest.localSlot())?.time).toBeUndefined()
    } finally {
      host.destroy()
      guest.destroy()
    }
  })

  it('resets drift rules and result scores across Race to Drift rematches', async () => {
    const network = new NearbyNetwork()
    const host = new NearbyRace(network.endpoint('host'), () => true)
    const guest = new NearbyRace(network.endpoint('guest'), () => true)
    try {
      await startPair(host, guest)
      expect(host.snapshot().drift).toEqual(driftTrack.drift)
      guest.finish(20, 240)
      host.finish(19, 300)
      await vi.waitFor(() => expect(host.snapshot().canRematch).toBe(true), { interval: 5 })
      expect(host.selectNextTrack(nearbyTrack)).toBe(true)
      await startRound(host, guest)
      expect(host.snapshot().drift).toBeUndefined()
      expect(guest.snapshot().drift).toBeUndefined()
      expect(host.standings().every(racer => racer.driftPoints === undefined)).toBe(true)
      guest.finish(20)
      host.finish(19)
      await vi.waitFor(() => expect(host.snapshot().canRematch).toBe(true), { interval: 5 })
      expect(host.selectNextTrack(driftTrack)).toBe(true)
      await startRound(host, guest)
      expect(host.snapshot()).toMatchObject({ drift: driftTrack.drift, laps: driftTrack.drift?.laps })
      expect(guest.snapshot()).toMatchObject({ drift: driftTrack.drift, laps: driftTrack.drift?.laps })
      expect(host.standings().every(racer => racer.driftPoints === undefined)).toBe(true)
    } finally {
      host.destroy()
      guest.destroy()
    }
  })

  it('keeps ordinary tracks out of drift mode', () => {
    const host = new NearbyRace(new NearbyNetwork().endpoint('host'), () => true)
    try {
      host.host({ track: nearbyTrack, laps: 2, lighting: 'day', car: 'blue' })
      expect(host.snapshot().drift).toBeUndefined()
    } finally {
      host.destroy()
    }
  })
})
