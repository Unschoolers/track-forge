import { describe, expect, it } from 'vitest'
import { decodeProfileAvatar, profileAvatarOptions, selectProfileAvatar, selectedProfileAvatarId, STARTER_AVATARS } from '@/domain/progression/profileAvatars'

describe('profile avatars', () => {
  it('offers all unique starter portraits without ownership', () => {
    expect(STARTER_AVATARS).toHaveLength(16)
    expect(new Set(profileAvatarOptions({}).map(option => option.id)).size).toBe(16)
    expect(selectProfileAvatar({ profileAvatarId: 'starter:rebel' })).toEqual({ starterId: 'starter:rebel', rarity: 'Common' })
  })
  it('preserves legacy selection and respects explicit none', () => {
    const progress = { ownedOutfits: ['blue:s1-legendary'], equippedOutfits: { blue: 'blue:s1-legendary' } }
    expect(selectedProfileAvatarId(progress)).toBe('blue:s1-legendary')
    expect(selectProfileAvatar(progress)).toEqual({ car: 'blue', rarity: 'Legendary' })
    expect(selectProfileAvatar({ ...progress, profileAvatarId: null })).toBeUndefined()
  })
  it('does not expose unknown or unrevealed collectibles', () => {
    const progress = { ownedOutfits: ['blue:s1-common', 'blue:unknown'], racerCards: [{ week: 1, car: 'blue' as const, rank: 10, entrants: 10, revealed: false }] }
    expect(profileAvatarOptions(progress)).toHaveLength(16)
    expect(decodeProfileAvatar({ starterId: 'starter:fake', rarity: 'Common' })).toBeUndefined()
    expect(decodeProfileAvatar({ car: 'blue', rarity: 'Rare' })).toEqual({ car: 'blue', rarity: 'Rare' })
  })
})

it('preserves a legacy podium entitlement when a matching new award remains unrevealed', () => {
  const progress = { ownedOutfits: ['blue:podium-racer', 'blue:s1-legendary'], equippedOutfits: { blue: 'blue:podium-racer' }, racerCards: [{ week: 1, car: 'blue' as const, rank: 1, entrants: 10, revealed: false }] }
  expect(selectProfileAvatar(progress)).toEqual({ car: 'blue', rarity: 'Legendary' })
})

it('unlocks a single stable uploaded portrait after reveal across Cup cars and tiers', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  const card = { week: 1, car: 'red' as const, rank: 1, entrants: 20, revealed: false, racerReward }
  const progress = { ownedOutfits: ['blue:racer-nova-l'], racerCards: [card] }
  expect(profileAvatarOptions(progress).some(option => option.id === 'racer:nova')).toBe(false)
  const revealed = { ...progress, racerCards: [{ ...card, revealed: true }] }
  expect(profileAvatarOptions(revealed).filter(option => option.id === 'racer:nova')).toMatchObject([{ label: 'Nova' }])
  expect(selectProfileAvatar({ ...revealed, profileAvatarId: 'racer:nova' })).toEqual({ car: 'blue', rarity: 'Legendary', racerReward })
})

it('reuses a bundled profile portrait without granting a legacy card outfit', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { car: 'red' as const, rarity: 'Rare' as const } }
  const card = { week: 1, car: 'blue' as const, rank: 1, entrants: 10, revealed: true, racerReward }
  const progress = { ownedOutfits: ['blue:racer-nova-l'], racerCards: [card], profileAvatarId: 'red:s1-rare' }
  expect(selectProfileAvatar(progress)).toEqual({ car: 'red', rarity: 'Rare' })
  expect(profileAvatarOptions(progress).filter(option => option.id === 'red:s1-rare')).toHaveLength(1)
})

it('keeps a selected racer available while later tiers or artwork revisions arrive', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  const first = { week: 1, car: 'red' as const, rank: 1, entrants: 10, revealed: true, racerReward }
  const later = { ...first, week: 8, rank: 10, revealed: false, racerReward: { ...racerReward, revision: 'd'.repeat(64) } }
  const progress = { ownedOutfits: ['blue:racer-nova-l', 'blue:racer-nova-c'], racerCards: [first, later], profileAvatarId: 'racer:nova' }
  expect(selectProfileAvatar(progress)).toMatchObject({ racerReward })
  expect(profileAvatarOptions(progress).filter(option => option.id === 'racer:nova')).toHaveLength(1)
  expect(selectProfileAvatar({ ...progress, racerCards: [first, { ...later, revealed: true }] })).toMatchObject({ racerReward: later.racerReward })
})

it('unlocks only the revealed tier avatar, retaining the base selection', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'base', revision: 'b'.repeat(64) }, avatarVariants: { Rare: { id: 'rare', revision: 'c'.repeat(64) } } }
  const base = { week: 1, car: 'red' as const, rank: 10, entrants: 10, revealed: true, racerReward }
  const variant = { ...base, week: 8, rank: 4, entrants: 16, revealed: false }
  const progress = { ownedOutfits: ['blue:racer-nova-c', 'blue:racer-nova-r'], racerCards: [base, variant], profileAvatarId: 'racer:nova' }
  expect(profileAvatarOptions(progress).some(option => option.id === 'racer:nova:rare')).toBe(false)
  expect(selectProfileAvatar(progress)).toMatchObject({ rarity: 'Common' })
  const revealed = { ...progress, racerCards: [base, { ...variant, revealed: true }] }
  expect(profileAvatarOptions(revealed).find(option => option.id === 'racer:nova:rare')?.portrait).toMatchObject({ rarity: 'Rare', racerReward })
  expect(selectProfileAvatar(revealed)).toMatchObject({ rarity: 'Common' })
  expect(decodeProfileAvatar({ car: 'blue', rarity: 'Rare', racerReward })).toMatchObject({ racerReward })
})

it('reuses starter or bundled portrait IDs for tier variants without duplication', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'base', revision: 'b'.repeat(64) }, avatarVariants: { Rare: { starterId: 'starter:rebel' }, Legendary: { car: 'red' as const, rarity: 'Rare' as const } } }
  const base = { week: 1, car: 'blue' as const, rank: 4, entrants: 16, revealed: true, racerReward }
  const progress = { ownedOutfits: ['blue:racer-nova-r', 'blue:racer-nova-l'], racerCards: [base, { ...base, week: 8, rank: 1 }] }
  expect(profileAvatarOptions(progress).filter(option => option.id === 'starter:rebel')).toHaveLength(1)
  expect(profileAvatarOptions(progress).filter(option => option.id === 'red:s1-rare')).toHaveLength(1)
  expect(profileAvatarOptions(progress).some(option => option.id === 'racer:nova')).toBe(false)
})

it('keeps different revisions of the same uploaded asset as distinct earned portraits', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) }, avatarVariants: { Rare: { id: 'portrait', revision: 'c'.repeat(64) } } }
  const common = { week: 1, car: 'red' as const, rank: 10, entrants: 10, revealed: true, racerReward }
  const rare = { ...common, week: 8, rank: 4, entrants: 16 }
  const progress = { ownedOutfits: ['blue:racer-nova-c', 'blue:racer-nova-r'], racerCards: [common, rare] }
  const options = profileAvatarOptions(progress)
  expect(options.find(option => option.id === 'racer:nova')?.portrait).toMatchObject({ rarity: 'Common' })
  expect(options.find(option => option.id === 'racer:nova:rare')?.portrait).toMatchObject({ rarity: 'Rare' })
  expect(selectProfileAvatar({ ...progress, profileAvatarId: 'racer:nova:rare' })).toMatchObject({ rarity: 'Rare' })
})
