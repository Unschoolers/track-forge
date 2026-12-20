import { expect, it } from 'vitest'
import { decodeRacerDefinition, decodeRacerRef, publishedRacerScenes, racerRef } from '@/domain/contentStudio/racers'
import { decodeRacerScenes } from '@/domain/contentStudio/cardScenes'
import { decodeCardBackground, sameBackground } from '@/domain/contentStudio/cardBackground'

const revision = 'a'.repeat(64)
const ref = { id: 'background:pit-lane', revision }
const framing = { x: 0.14, y: -0.08, scale: 1.15 }
const original = {
  id: 'pilot', label: 'Pilot', avatar: { car: 'red', rarity: 'Common' },
  cards: { Common: { id: 'pilot-pose', revision }, Legendary: { id: 'alternate', revision } },
} as const

it('inherits the backdrop independently of the cutout and its placement', () => {
  const common = { background: ref, framing }
  const definition = decodeRacerDefinition({ ...original, scenes: {
    Common: common, Rare: { background: 'circuit' }, 'Super Rare': { framing: { ...framing, scale: 1 } },
  } })
  expect(publishedRacerScenes(definition)).toEqual({
    Common: common,
    Rare: { background: 'circuit', framing },
    'Super Rare': { background: ref, framing: { ...framing, scale: 1 } },
    Legendary: { background: ref },
  })
})

it('preserves old definition shapes and keeps authoring data out of earned Cup receipts', () => {
  expect(decodeRacerDefinition(original)).toStrictEqual(original)
  expect(publishedRacerScenes(original)).toEqual({})
  const definition = decodeRacerDefinition({ ...original, scenes: { Rare: { background: 'hearth' } } })
  const wire = racerRef({ definition, state: 'published', revision, updatedAt: 1 })
  expect(decodeRacerRef(wire)).toEqual({ id: original.id, label: original.label, avatar: original.avatar, revision })
  expect(() => decodeRacerRef({ ...wire, scenes: definition.scenes })).toThrow()
})

it.each([
  null, [], { Basic: { background: 'hearth' } }, { Rare: {} }, { Legendary: { framing: { ...framing, scale: 4 } } },
  { Common: { background: 'hearth', url: 'image.png' } }, { Rare: { background: 'circuit', framing: {} } },
])('rejects an invalid scene map %j', raw => {
  expect(() => decodeRacerScenes(raw)).toThrow()
})

it.each([
  'https://example.org/image.png', null, {}, { ...ref, id: '../other' }, { ...ref, id: 'b'.repeat(81) },
  { ...ref, revision: 'latest' }, { ...ref, url: 'https://example.org/other' },
])('rejects unpinned or unrecognized backgrounds %j', raw => {
  expect(decodeCardBackground(raw)).toBeUndefined()
})

it('compares a saved selection by both ID and full revision', () => {
  expect(sameBackground(ref, { ...ref })).toBe(true)
  expect(sameBackground(ref, { ...ref, id: 'other' })).toBe(false)
  expect(sameBackground(ref, { ...ref, revision: 'b'.repeat(64) })).toBe(false)
})
