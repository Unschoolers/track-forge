import { describe, expect, it, vi } from 'vitest'
import { NearbyReactions, type NearbyReaction } from '@/application/multiplayer/nearbyReactions'
import type { Phase } from '@/application/multiplayer/nearbyRaceContracts'

function room(role: 'host' | 'guest') {
  let now = 0
  let round = 1
  let phase: Phase = 'racing'
  const finished = new Set<number>([0, 1, 2])
  const send = vi.fn<(ids: string[], message: NearbyReaction) => void>()
  const reactions = new NearbyReactions({
    state: () => ({ phase, role, round, slot: role === 'host' ? 0 : 1 }),
    finished: slot => finished.has(slot),
    endpoints: () => role === 'host' ? ['guest1', 'guest2'] : ['host'],
    now: () => now, send,
  })
  return { reactions, finished, send, advance: (ms: number) => { now += ms },
    nextRound: () => { round++; reactions.reset() }, leaveResults: () => { phase = 'lobby' } }
}

const reaction: NearbyReaction = { type: 'reaction', round: 1, slot: 1, sequence: 1, reaction: 'smile' }

describe('Nearby post-race reactions', () => {
  it('relays only a finished authenticated guest to every connected peer and rejects replay', () => {
    const host = room('host')
    const receive = vi.fn()
    host.reactions.subscribe(receive)
    host.reactions.receive(reaction, false, 2)
    host.finished.delete(1)
    host.reactions.receive(reaction, false, 1)
    expect(host.send).not.toHaveBeenCalled()
    host.finished.add(1)
    host.reactions.receive(reaction, false, 1)
    expect(host.send).toHaveBeenCalledWith(['guest1', 'guest2'], reaction)
    expect(receive).toHaveBeenCalledOnce()
    host.reactions.receive({ ...reaction, sequence: 2 }, false, 1)
    host.advance(2000)
    host.reactions.receive(reaction, false, 1)
    expect(host.send).toHaveBeenCalledTimes(1)
    host.reactions.receive({ ...reaction, sequence: 2 }, false, 1)
    expect(host.send).toHaveBeenCalledTimes(2)
  })

  it('uses only host relays on guests and allows immediate reactions after finishing', () => {
    const guest = room('guest')
    const receive = vi.fn()
    guest.reactions.subscribe(receive)
    guest.finished.delete(1)
    expect(guest.reactions.send('kiss')).toBe(false)
    guest.finished.add(1)
    expect(guest.reactions.send('kiss')).toBe(true)
    expect(guest.reactions.send('skull')).toBe(false)
    expect(guest.send).toHaveBeenCalledWith(['host'], { ...reaction, reaction: 'kiss' })
    guest.reactions.receive(reaction, false, 1)
    expect(receive).not.toHaveBeenCalled()
    guest.reactions.receive(reaction, true, undefined)
    expect(receive).toHaveBeenCalledOnce()
    guest.advance(3000)
    expect(guest.reactions.recent()).toEqual([])
    expect(guest.reactions.send('peace')).toBe(true)
  })

  it('clears previous rounds and rejects stale or out-of-phase packets', () => {
    const host = room('host')
    expect(host.reactions.send('cry')).toBe(true)
    host.nextRound()
    expect(host.reactions.recent()).toEqual([])
    host.reactions.receive(reaction, false, 1)
    expect(host.send).toHaveBeenCalledTimes(1)
    expect(host.reactions.send('peace')).toBe(true)
    host.leaveResults()
    host.reactions.receive({ ...reaction, round: 2 }, false, 1)
    expect(host.reactions.send('smile')).toBe(false)
    expect(host.send).toHaveBeenCalledTimes(2)
  })
})
