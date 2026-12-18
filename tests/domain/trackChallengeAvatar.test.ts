import { expect, it } from 'vitest'
import { decodeTrackChallengeEvent } from '@/domain/progression/trackChallenge'

const event = {
  kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64),
  trackName: 'Rally', revision: 'b'.repeat(64), targetTime: 42,
}

it('preserves an equipped sender portrait and accepts legacy challenges without one', () => {
  const senderAvatar = { car: 'blue', rarity: 'Legendary' }
  expect(decodeTrackChallengeEvent({ ...event, senderAvatar })).toEqual({ ...event, senderAvatar })
  expect(decodeTrackChallengeEvent(event)).toEqual(event)
})

it.each([null, {}, { car: 'invalid', rarity: 'Rare' }, { car: 'blue', rarity: 'invalid' }])(
  'rejects invalid sender portrait metadata %s', senderAvatar => {
    expect(decodeTrackChallengeEvent({ ...event, senderAvatar })).toBeNull()
  },
)

it('strips unrecognized portrait fields', () => {
  expect(decodeTrackChallengeEvent({ ...event, senderAvatar: { car: 'red', rarity: 'Rare', url: 'https://example.com' } }))
    .toEqual({ ...event, senderAvatar: { car: 'red', rarity: 'Rare' } })
})

it('uses a separate, backward-compatible field for a starter portrait', () => {
  const senderStarterAvatar = { starterId: 'starter:rebel', rarity: 'Common' }
  expect(decodeTrackChallengeEvent({ ...event, senderStarterAvatar })).toEqual({ ...event, senderStarterAvatar })
  expect(decodeTrackChallengeEvent({ ...event, senderAvatar: senderStarterAvatar })).toBeNull()
  expect(decodeTrackChallengeEvent({ ...event, senderStarterAvatar: { ...senderStarterAvatar, rarity: 'Rare' } })).toBeNull()
  expect(decodeTrackChallengeEvent({ ...event, senderStarterAvatar, senderAvatar: { car: 'red', rarity: 'Rare' } })).toBeNull()
})
