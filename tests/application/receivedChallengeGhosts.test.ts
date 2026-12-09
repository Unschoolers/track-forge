import { describe, expect, it } from 'vitest'
import { MAX_RECEIVED_GHOSTS_PER_TRACK, mergeReceivedGhostCollections, receivedGhostEvictions, type ReceivedChallengeGhost } from '@/application/library/receivedChallengeGhosts'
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

it('merges previously independent caches without mixing accounts and protects the rematch', () => {
  const source = { ...ghost(0), trackId: asTrackId('old') }
  const target = ghost(1).trackId
  const rows = [...full, source, { ...ghost(10), trackId: source.trackId }, { ...source, owner: 'account-b' }]
  const merged = mergeReceivedGhostCollections(rows, target, source.messageId)
  expect(merged.filter(row => row.owner === source.owner)).toHaveLength(MAX_RECEIVED_GHOSTS_PER_TRACK)
  expect(merged.filter(row => row.owner === 'account-b')).toEqual([{ ...source, owner: 'account-b', trackId: target }])
  expect(merged.some(row => row.owner === source.owner && row.messageId === source.messageId)).toBe(true)
  expect(merged.every(row => row.trackId === target)).toBe(true)
})
