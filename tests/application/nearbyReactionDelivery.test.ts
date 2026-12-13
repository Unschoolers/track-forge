import { describe, expect, it, vi } from 'vitest'
import { decodeControl } from '@/application/multiplayer/controlProtocol'
import { NearbyControlDelivery } from '@/application/multiplayer/nearbyControlDelivery'
import { NearbyResultDelivery } from '@/application/multiplayer/nearbyResultDelivery'
import type { NearbyReaction } from '@/application/multiplayer/nearbyReactions'

function setup() {
  let generation = 1
  let round = 1
  let releaseSlow: (() => void) | undefined
  const send = vi.fn(async (ids: string[], _bytes: Uint8Array) => {
    if (ids.includes('slow')) await new Promise<void>(resolve => { releaseSlow = resolve })
    if (ids.includes('broken')) throw new Error('disconnected')
  })
  const fail = vi.fn()
  const record = vi.fn()
  const resultDelivery = new NearbyResultDelivery({
    generation: () => generation, round: () => round, isRacing: () => true,
    isConnected: () => true, send, record, errorKind: () => 'test', changed: () => undefined, failed: fail,
  })
  const delivery = new NearbyControlDelivery({
    transport: { send }, resultDelivery, generation: () => generation, reactionRound: () => round,
    obsoleteReady: () => false, record, errorKind: () => 'test', fail,
  })
  return { delivery, send, record, fail, nextRoom: () => { generation++ }, nextRound: () => { round++ }, release: () => releaseSlow?.() }
}
const message: NearbyReaction = { type: 'reaction', round: 1, slot: 0, sequence: 1, reaction: 'peace' }

describe('Nearby cosmetic control delivery', () => {
  it('isolates stalled and failed peers while retaining a bounded pending reaction', async () => {
    const { delivery, send, fail, release, record } = setup()
    delivery.send(['slow', 'fast', 'broken'], message)
    await vi.waitFor(() => expect(record).toHaveBeenCalledWith('control', { kind: 'reaction', result: 'failed', error: 'test' }))
    delivery.send(['slow', 'fast'], { ...message, sequence: 2 })
    await vi.waitFor(() => expect(send.mock.calls.filter(([ids]) => ids.includes('fast'))).toHaveLength(2))
    expect(send.mock.calls.filter(([ids]) => ids.includes('slow'))).toHaveLength(1)
    expect(record).toHaveBeenCalledWith('control', { kind: 'reaction', result: 'queued' })
    expect(fail).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(send.mock.calls.filter(([ids]) => ids.includes('slow'))).toHaveLength(2))
    release()
  })

  it('delivers a simultaneous eight-racer burst to a healthy peer in order', async () => {
    const { delivery, send } = setup()
    for (let slot = 0; slot < 8; slot++) delivery.send(['fast'], { ...message, slot })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(8))
    expect(send.mock.calls.map(([, bytes]) => decodeControl(bytes))).toEqual(
      Array.from({ length: 8 }, (_, slot) => ({ ...message, slot })),
    )
  })

  it('coalesces repeat senders and discards pending reactions from an obsolete round', async () => {
    const { delivery, send, release, nextRound } = setup()
    delivery.send(['slow'], message)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    delivery.send(['slow'], { ...message, sequence: 2 })
    delivery.send(['slow'], { ...message, sequence: 3 })
    delivery.send(['slow'], { ...message, slot: 1 })
    release()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(decodeControl(send.mock.calls[1]?.[1] ?? new Uint8Array())).toEqual({ ...message, sequence: 3 })
    nextRound()
    delivery.send(['slow'], { ...message, round: 2 })
    release()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(decodeControl(send.mock.calls[2]?.[1] ?? new Uint8Array())).toEqual({ ...message, round: 2 })
    release()
  })

  it('does not deliver a queued reaction after the room generation changes', async () => {
    const { delivery, send, nextRoom } = setup()
    delivery.send(['fast'], message)
    nextRoom()
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
    delivery.send(['fast'], { ...message, sequence: 2 })
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  })
})
