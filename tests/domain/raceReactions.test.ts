import { expect, it } from 'vitest'
import { decodeTrackChallengeEvent, isRaceReaction, RACE_REACTIONS } from '@/domain/progression/trackChallenge'

it('preserves the six existing reaction IDs and appends cool and taunt', () => {
  expect(Object.keys(RACE_REACTIONS)).toEqual(['kiss', 'smile', 'cry', 'angry', 'skull', 'peace', 'cool', 'taunt'])
  expect(RACE_REACTIONS).toMatchObject({ cool: '😎', taunt: '😜' })
  expect(isRaceReaction('cool')).toBe(true)
  expect(isRaceReaction('taunt')).toBe(true)
  expect(isRaceReaction('custom')).toBe(false)
})

it.each(['cool', 'taunt'] as const)('roundtrips %s through challenge metadata decoding', reaction => {
  const event = { kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64), trackName: 'Rally',
    revision: 'b'.repeat(64), targetTime: 42, reaction }
  expect(decodeTrackChallengeEvent(event)).toEqual(event)
})
