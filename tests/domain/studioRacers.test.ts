import { expect, it } from 'vitest'
import { avatarAsset, cardAsset, decodeRacerDefinition, decodeRacerRecord, decodeRacerRef, racerRef, STUDIO_RACER_GIFTING } from '@/domain/contentStudio/racers'
import { STARTER_AVATARS } from '@/domain/progression/profileAvatars'
import { STUDIO_RARITIES } from '@/domain/contentStudio/catalog'

const common = { id: 'card:rookie', revision: 'a'.repeat(64) }
const alternate = { id: 'card:rookie-2', revision: 'b'.repeat(64) }
const blank = { id: 'rookie', label: 'Rookie', avatar: { starterId: 'starter:rookie' }, cards: {} }
const record = { definition: blank, revision: 'c'.repeat(64), state: 'draft' as const, updatedAt: 1 }

it('accepts all pre-existing starter portraits without granting or requiring cards', () => {
  expect(STARTER_AVATARS).toHaveLength(16)
  for (const { id } of STARTER_AVATARS) {
    const definition = { ...blank, avatar: { starterId: id } }
    expect(decodeRacerRecord({ ...record, definition }).definition).toEqual(definition)
  }
  expect(() => decodeRacerRecord({ ...record, state: 'published' })).toThrow(/Common/)
  expect(STUDIO_RACER_GIFTING).toBe('not-giftable')
})

it('uses Common directly even when other rarities have overrides', () => {
  const original = decodeRacerDefinition({ ...blank, cards: { Common: common, Legendary: alternate } })
  const revised = decodeRacerDefinition({ ...original, cards: { ...original.cards, Rare: alternate } })
  expect(STUDIO_RARITIES.map(tier => cardAsset(original, tier))).toEqual([common, common, common, alternate])
  expect(STUDIO_RARITIES.map(tier => cardAsset(revised, tier))).toEqual([common, alternate, common, alternate])
  const ref = racerRef({ ...record, state: 'published', definition: original })
  expect(decodeRacerRef(ref)).toEqual(ref)
  expect(ref).not.toHaveProperty('cards')
})

it('rejects ambiguous avatars, arbitrary URLs, invalid revisions, unknown rarities and malformed IDs', () => {
  for (const change of [
    { avatar: { ...blank.avatar, ...alternate } }, { avatar: { starterId: 'starter:fake' } },
    { avatar: { url: 'https://example.org' } }, { cards: { Mythic: common } },
    { cards: { Legendary: { ...alternate, revision: 'latest' } } }, { id: '../roster' },
  ]) expect(() => decodeRacerDefinition({ ...blank, ...change })).toThrow()
})

it('preserves legacy identities and resolves bundled cards and variant avatars by tier', () => {
  const bundled = { car: 'yellow', rarity: 'Legendary' }
  const variant = { car: 'green', rarity: 'Rare' }
  const definition = decodeRacerDefinition({ ...blank, avatarVariants: { Rare: variant }, cards: { Common: bundled, Legendary: alternate } })
  expect(avatarAsset(definition, 'Rare')).toEqual(variant)
  expect(avatarAsset(definition, 'Legendary')).toEqual(blank.avatar)
  const ref = racerRef({ ...record, definition })
  expect(ref.bundledCards).toEqual({ Common: bundled, Rare: bundled, 'Super Rare': bundled })
  expect(decodeRacerRef(ref)).toEqual(ref)
  expect(racerRef({ ...record, definition: decodeRacerDefinition({ ...blank, cards: { Common: common } }) })).not.toHaveProperty('bundledCards')
  expect(() => decodeRacerDefinition({ ...blank, avatarVariants: { Common: variant } })).toThrow()
  expect(() => decodeRacerDefinition({ ...blank, cards: { Common: { car: 'yellow', rarity: 'Rare' } } })).toThrow()
})
