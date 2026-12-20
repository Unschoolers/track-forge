import { describe, expect, it } from 'vitest'
import {
  decodeCardFraming, decodeSeasonCardFraming, DEFAULT_CARD_FRAMING, normalizeCardFraming,
} from '@/domain/progression/seasonCardFraming'
import { winterCardOutfit } from '@/domain/progression/winterCards'

const id = winterCardOutfit('blue', 'Common')
const other = winterCardOutfit('yellow', 'Legendary')

describe('season card framing', () => {
  it('clamps gestures to inclusive limits and restores nonfinite values', () => {
    expect(normalizeCardFraming({ x: -2, y: 2, scale: 3 })).toEqual({ x: -0.5, y: 0.5, scale: 1.75 })
    expect(normalizeCardFraming({ x: NaN, y: Infinity, scale: -Infinity })).toEqual(DEFAULT_CARD_FRAMING)
    expect(normalizeCardFraming({ x: 0.1, y: -0.2, scale: 0.2 })).toEqual({ x: 0.1, y: -0.2, scale: 0.5 })
  })

  it('decodes valid boundaries and preserves independent card values', () => {
    const cards = { [id]: { x: -0.5, y: 0.5, scale: 0.5 }, [other]: { x: 0, y: 0, scale: 1.75 } }
    expect(decodeSeasonCardFraming({ revision: 2, cards })).toEqual({ revision: 2, cards })
    expect(decodeSeasonCardFraming({ revision: 0, cards: {} })).toEqual({ revision: 0, cards: {} })
  })

  it('decodes shared and per-card backgrounds without changing legacy documents', () => {
    const upload = { id: 'snow-scene', revision: 'a'.repeat(64) }
    const value = { revision: 3, cards: { [id]: DEFAULT_CARD_FRAMING }, background: 'circuit',
      backgrounds: { [other]: upload } }
    expect(decodeSeasonCardFraming(value)).toEqual(value)
    for (const invalid of [
      { ...value, background: 'unknown' },
      { ...value, backgrounds: { [other]: { ...upload, revision: 'bad' } } },
      { ...value, backgrounds: { unknown: 'hearth' } },
      { ...value, backgrounds: null },
    ]) expect(decodeSeasonCardFraming(invalid)).toBeUndefined()
  })

  it.each([
    null, [], {}, { x: 0, y: 0 }, { x: 0, y: 0, scale: 1, extra: true },
    { x: 0.51, y: 0, scale: 1 }, { x: 0, y: -0.51, scale: 1 },
    { x: 0, y: 0, scale: 0.49 }, { x: 0, y: 0, scale: 1.76 },
    { x: '0', y: 0, scale: 1 }, { x: NaN, y: 0, scale: 1 },
  ])('rejects invalid framing %j', value => {
    expect(decodeCardFraming(value)).toBeUndefined()
  })

  it.each([
    null, [], {}, { revision: -1, cards: {} }, { revision: 0.5, cards: {} },
    { revision: Number.MAX_SAFE_INTEGER + 1, cards: {} }, { revision: 1, cards: [] },
    { revision: 1, cards: { unknown: DEFAULT_CARD_FRAMING } },
    { revision: 1, cards: { 'blue:stock-vehicle': DEFAULT_CARD_FRAMING } },
    { revision: 1, cards: { [id]: { x: 0, y: 0, scale: 99 } } },
    { revision: 1, cards: {}, extra: true },
  ])('rejects malformed documents %j', value => {
    expect(decodeSeasonCardFraming(value)).toBeUndefined()
  })
})
