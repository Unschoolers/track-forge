import { describe, expect, it } from 'vitest'
import { decodeFriend } from '@/domain/progression/friends'
import { formatPlayerReference, isPlayerReference, playerReferenceInput } from '@/domain/progression/playerReference'
import { personalHash } from '@/application/progression/cloudProgress'

const reference = 'TF-0519BBC2FF73DD43A6FA5ECB'
const friend = { id: '12345678-1234-4123-8123-123456789abc', name: 'Racer', state: 'accepted' }

describe('player references', () => {
  it('preserves the player name screen SHA-256 identity', async () => {
    const input = playerReferenceInput('example-account')
    expect(input).toBe('trackforge:player-reference:v1:example-account')
    expect(formatPlayerReference(await personalHash(input))).toBe(reference)
    expect(() => formatPlayerReference('abc')).toThrow('Invalid SHA-256 hash.')
  })

  it('accepts only canonical IDs on accepted friends and permits older responses', () => {
    expect(isPlayerReference(reference)).toBe(true)
    expect(isPlayerReference(reference.toLowerCase())).toBe(false)
    expect(decodeFriend({ ...friend, playerReference: reference })).toEqual({ ...friend, playerReference: reference })
    expect(decodeFriend(friend)).toEqual(friend)
    expect(decodeFriend({ ...friend, playerReference: 'TF-123' })).toBeNull()
    expect(decodeFriend({ ...friend, state: 'incoming', playerReference: reference })).toBeNull()
    expect(decodeFriend({ ...friend, state: 'outgoing', playerReference: reference })).toBeNull()
  })
})
