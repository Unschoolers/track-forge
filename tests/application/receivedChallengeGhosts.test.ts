import { describe, expect, it } from 'vitest'
import { MAX_RECEIVED_GHOSTS_PER_TRACK, receivedGhostEvictions, type ReceivedChallengeGhost } from '@/application/library/receivedChallengeGhosts'
import { asTrackId } from '@/domain/model'

function ghost(index: number): ReceivedChallengeGhost {
  return { owner: 'account-a', trackId: asTrackId('canonical-track'),
    messageId: String(1796688000000 + index) + ':' + 'a'.repeat(64), content: 'signed-content-' + index }
}

const full = Array.from({ length: MAX_RECEIVED_GHOSTS_PER_TRACK }, (_, index) => ghost(index))
describe('received challenge ghost retention', () => {
  it('does not evict on an idempotent reopen of a full collection', () => {
    expect(receivedGhostEvictions(full, ghost(2))).toEqual([])
  })
  it('evicts only the oldest inactive record when a new message arrives', () => {
    expect(receivedGhostEvictions([...full].reverse(), ghost(10), ghost(0).messageId)).toEqual([ghost(1).messageId])
  })
  it('protects an older incoming challenge when reopening from inbox', () => {
    expect(receivedGhostEvictions(full, ghost(-1))).toEqual([ghost(0).messageId])
  })
  it('rejects cross-account collections and changes to an immutable message', () => {
    expect(() => receivedGhostEvictions(full, { ...ghost(10), owner: 'other' })).toThrow('ownership')
    expect(() => receivedGhostEvictions(full, { ...ghost(2), content: 'changed' })).toThrow('payload changed')
  })
})
