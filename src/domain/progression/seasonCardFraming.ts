import { winterCard } from './winterCards.js'
import { decodeCardBackground, type CardBackground } from '../contentStudio/cardBackground.js'

export { DEFAULT_CARD_FRAMING, decodeCardFraming, normalizeCardFraming, type CardFraming } from '../contentStudio/cardFraming.js'
import { decodeCardFraming, type CardFraming } from '../contentStudio/cardFraming.js'

export interface SeasonCardFraming {
  readonly revision: number
  readonly cards: Readonly<Partial<Record<string, CardFraming>>>
  readonly background?: CardBackground
  readonly backgrounds?: Readonly<Partial<Record<string, CardBackground>>>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isSeasonCardRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function decodeSeasonCardFraming(value: unknown): SeasonCardFraming | undefined {
  if (!record(value) || Object.keys(value).some(key => !['revision', 'cards', 'background', 'backgrounds'].includes(key)) || !isSeasonCardRevision(value.revision) || !record(value.cards)) return undefined
  const cards: Record<string, CardFraming> = {}
  for (const [id, raw] of Object.entries(value.cards)) {
    const framing = decodeCardFraming(raw)
    if (!winterCard(id) || !framing) return undefined
    cards[id] = framing
  }
  const background = value.background === undefined ? undefined : decodeCardBackground(value.background)
  if (value.background !== undefined && background === undefined) return undefined
  const backgrounds = decodeBackgrounds(value.backgrounds)
  if (backgrounds === null) return undefined
  return { revision: value.revision, cards, ...(background === undefined ? {} : { background }),
    ...(backgrounds === undefined ? {} : { backgrounds }) }
}

function decodeBackgrounds(value: unknown): Record<string, CardBackground> | undefined | null {
  if (value === undefined) return undefined
  if (!record(value)) return null
  const result: Record<string, CardBackground> = {}
  for (const [id, raw] of Object.entries(value)) {
    const background = decodeCardBackground(raw)
    if (!winterCard(id) || background === undefined) return null
    result[id] = background
  }
  return result
}

/** Older clients understand only placement. Keep their response shape stable. */
export function legacySeasonCardFraming(value: SeasonCardFraming) {
  return { revision: value.revision, cards: value.cards }
}
