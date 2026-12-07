import { describe, expect, it } from 'vitest'
import { DEFAULT_AVATAR_PLACEMENT, normalizeAvatarPlacement, normalizeAvatarPlacements } from '@/application/avatarPlacement'

describe('avatar placement', () => {
  it('defaults to a smaller independent sticker on each screen', () => {
    const result = normalizeAvatarPlacements(undefined)
    expect(result.home).toEqual(DEFAULT_AVATAR_PLACEMENT)
    expect(result.start).toEqual(DEFAULT_AVATAR_PLACEMENT)
    expect(result.home).not.toBe(result.start)
  })

  it('bounds corrupt coordinates and scale without hiding the card by accident', () => {
    expect(normalizeAvatarPlacement({ x: -5, y: 2, scale: 9, hidden: 'yes' })).toEqual({ x: 0, y: 1, scale: 1, hidden: false })
    expect(normalizeAvatarPlacement({ x: NaN, y: Infinity, scale: 0 })).toEqual({ ...DEFAULT_AVATAR_PLACEMENT, scale: .25 })
  })

  it('preserves one valid screen when the other is missing', () => {
    const home = { x: .1, y: .2, scale: .4, hidden: true }
    expect(normalizeAvatarPlacements({ home })).toEqual({ home, start: DEFAULT_AVATAR_PLACEMENT })
  })
})
