import { describe, expect, it, vi } from 'vitest'
import { NearbyControlDelivery } from '@/application/multiplayer/nearbyControlDelivery'
import { NearbyResultDelivery } from '@/application/multiplayer/nearbyResultDelivery'
import type { NearbyReaction } from '@/application/multiplayer/nearbyReactions'

function setup() {
  let generation = 1
  let releaseSlow: (() => void) | undefined
  const send = vi.fn(async (ids: string[], _bytes: Uint8Array) => {
    if (ids.includes('slow')) await new Promise<void>(resolve => { releaseSlow = resolve })
    if (ids.includes('broken')) throw new Error('disconnected')
  })
  const fail = vi.fn()
  const record = vi.fn()
  const resultDelivery = new NearbyResultDelivery({
    generation: () => generation, round: () => 1, isRacing: () => true,
    isConnected: () => true, send, record, errorKind: () => 'test', changed: () => undefined, failed: fail,
  })
  const delivery = new NearbyControlDelivery({
    transport: { send }, resultDelivery, generation: () => generation,
    obsoleteReady: () => false, record, errorKind: () => 'test', fail,
  })
  return { delivery, send, record, fail, nextRoom: () => { generation++ }, release: () => releaseSlow?.() }
}
const message: NearbyReaction = { type: 'reaction', round: 1, slot: 0, sequence: 1, reaction: 'peace' }

describe('Nearby cosmetic control delivery', () => {
  it('isolates stalled and failed peers without queuing reactions or failing the room', async () => {
    const { delivery, send, fail, release, record } = setup()
    delivery.send(['slow', 'fast', 'broken'], message)
    await vi.waitFor(() => expect(record).toHaveBeenCalledWith('control', { kind: 'reaction', result: 'failed', error: 'test' }))
    delivery.send(['slow', 'fast'], { ...message, sequence: 2 })
    await vi.waitFor(() => expect(send.mock.calls.filter(([ids]) => ids.includes('fast'))).toHaveLength(2))
    expect(send.mock.calls.filter(([ids]) => ids.includes('slow'))).toHaveLength(1)
    expect(record).toHaveBeenCalledWith('control', { kind: 'reaction', result: 'busy' })
    expect(fail).not.toHaveBeenCalled()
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
