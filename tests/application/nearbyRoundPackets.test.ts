import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { NearbyPoseSync, type PoseRacer } from '@/application/multiplayer/nearbyPoseSync'
import { NearbyProgressSync } from '@/application/multiplayer/nearbyProgressSync'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import {
  decodePose, decodePoseBatch, decodeProgress, encodePose, encodePoseBatch,
  encodeProgress, RemoteGhost, POSE_BYTES, PROGRESS_BYTES,
} from '@/application/multiplayer/raceWire'
import { nearbyCar } from '../fixtures/nearbyRace'

const rival = nearbyCar('red', 40)

describe('Nearby rematch packet round isolation', () => {
  it('encodes a 4-bit round epoch in 24/8-byte packet sizes', () => {
    const pose = encodePose(1, 1, 0, { vehicle: rival, round: 15, sampleTimeMs: 0 })
    const progress = encodeProgress(1, 1, 13.25, 15)
    expect(pose).toHaveLength(POSE_BYTES)
    expect(progress).toHaveLength(PROGRESS_BYTES)
    expect(decodePose(pose)).toMatchObject({ slot: 1, round: 15, sequence: 1 })
    expect(decodeProgress(progress)).toEqual({ slot: 1, round: 15, sequence: 1, progress: 13.25 })
    expect(decodePose(encodePose(1, 1, 0, { vehicle: rival, round: 0, sampleTimeMs: 0 }))?.round).toBe(0)
    expect(decodeProgress(encodeProgress(1, 1, 0))?.round).toBe(0)
    expect(decodeProgress(new Uint8Array([4, 0x80, 0, 0, 0, 0, 0, 0]))).toBeNull()
    expect(() => encodePose(1, 1, 0, { vehicle: rival, round: -1, sampleTimeMs: 0 })).toThrow(RangeError)
    expect(() => encodeProgress(1, 1, 13, 65536)).toThrow(RangeError)
  })

  it('rejects mixing old and new rounds within a host pose batch', () => {
    const old = encodePose(1, 30, 0, { vehicle: rival, round: 0, sampleTimeMs: 0 })
    const next = encodePose(2, 0, 0, { vehicle: rival, round: 1, sampleTimeMs: 0 })
    expect(() => encodePoseBatch([old, next])).toThrow(RangeError)
    const valid = encodePoseBatch([next])
    expect(decodePoseBatch(valid)?.[0]?.round).toBe(1)
  })

  it('drops late previous-round poses before they contaminate fresh sequence state', () => {
    let now = 100
    const sync = new NearbyPoseSync(async () => undefined, () => now)
    const racers = new Map<number, PoseRacer>([
      [1, { ghost: new RemoteGhost('red'), identity: DEFAULT_PLAYER_IDENTITY }],
    ])
    sync.setRound(1)
    sync.setStartAt(0)
    expect(sync.receive(encodePose(1, 65535, 0, { vehicle: rival, round: 0, sampleTimeMs: 0 }), false, 1, 0, racers)).toBe(true)
    expect(sync.counts.relayed).toBe(0)
    expect(sync.receive(encodePose(1, 0, 0, { vehicle: rival, round: 1, sampleTimeMs: now }), false, 1, 0, racers)).toBe(true)
    expect(sync.counts.relayed).toBe(1)
    now += 20
    expect(sync.receive(encodePose(1, 1, 0, { vehicle: rival, round: 1, sampleTimeMs: now }), false, 1, 0, racers)).toBe(true)
    expect(sync.counts.relayed).toBe(2)
    sync.reset()
    sync.setRound(2)
    sync.setStartAt(0)
    expect(sync.receive(encodePose(1, 65535, 0, { vehicle: rival, round: 1, sampleTimeMs: 0 }), false, 1, 0, racers)).toBe(true)
    expect(sync.counts.relayed).toBe(0)
  })

  it('rejects old-round progress both on receive and host relay', async () => {
    const packets: Uint8Array[] = []
    const send = vi.fn(async (_recipients: string[], packet: Uint8Array) => { packets.push(packet) })
    const sync = new NearbyProgressSync(send, () => 100)
    sync.setRound(4)
    expect(sync.receive(requireFixture(decodeProgress(encodeProgress(1, 65535, 10, 3))))).toBe(false)
    expect(sync.receive(requireFixture(decodeProgress(encodeProgress(1, 0, 12, 4))))).toBe(true)
    sync.relay(encodeProgress(1, 65535, 10, 3), ['guest'])
    expect(send).not.toHaveBeenCalled()
    sync.relay(encodeProgress(1, 0, 12, 4), ['guest'])
    await Promise.resolve()
    expect(send).toHaveBeenCalledOnce()
    sync.update(0, 20, ['guest'])
    expect(decodeProgress(packets.at(-1) ?? new Uint8Array())?.round).toBe(4)
  })
})
