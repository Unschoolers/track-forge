import { expect, it } from 'vitest'
import { cardAsset, decodeRacerDefinition, decodeRacerRecord, decodeRacerRef, racerRef, STUDIO_RACER_GIFTING } from '@/domain/contentStudio/racers'
import { STARTER_AVATARS } from '@/domain/progression/profileAvatars'
import { STUDIO_RARITIES } from '@/domain/contentStudio/catalog'

const common = { id: 'card:rookie', revision: 'a'.repeat(64) }
const alternate = { id: 'card:rookie-2', revision: 'b'.repeat(64) }
const blank = { id: 'rookie', label: 'Rookie', avatar: { starterId: 'starter:rookie' }, cards: {} }
const record = { definition: blank, revision: 'c'.repeat(64), state: 'draft', updatedAt: 1 }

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
