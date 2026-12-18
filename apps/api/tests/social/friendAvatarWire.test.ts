import { expect, it } from 'vitest'
import { friendAvatarFields } from '../../src/social/friendService.js'

it('keeps starter portraits off the legacy avatar field', () => {
  const starter = { starterId: 'starter:rebel', rarity: 'Common' } as const
  const card = { car: 'blue', rarity: 'Legendary' } as const
  expect(friendAvatarFields(starter)).toEqual({ starterAvatar: starter })
  expect(friendAvatarFields(card)).toEqual({ avatar: card })
  expect(friendAvatarFields(undefined)).toEqual({})
})
