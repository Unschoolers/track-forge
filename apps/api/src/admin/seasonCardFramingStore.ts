import {
  decodeSeasonCardFraming, type CardFraming, type SeasonCardFraming,
} from '../../../../src/domain/progression/seasonCardFraming.js'
import type { CardBackground } from '../../../../src/domain/contentStudio/cardBackground.js'
import { requirePublishedBackground } from './cardBackgrounds.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PARTITION = 'admin-season-card-framing-v1'
const ID = 'published'
const KIND = 'season-card-framing'
const container = () => cosmosContainer(getConfig(), 'inbox')

interface FramingDocument {
  id: string
  userId: string
  kind: string
  framing: SeasonCardFraming
  ttl: number
  _etag: string
}

function conflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Card framing changed. Reload and try again.')
}

function decodeDocument(value: FramingDocument): SeasonCardFraming {
  const framing = decodeSeasonCardFraming(value.framing)
  if (!framing || value.id !== ID || value.userId !== PARTITION || value.kind !== KIND ||
    typeof value._etag !== 'string' || !value._etag) throw new Error('Invalid season card framing record.')
  return framing
}

async function readDocument(): Promise<FramingDocument | undefined> {
  try { return (await withCosmosRetry(() => container().item(ID, PARTITION).read<FramingDocument>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

export async function readSeasonCardFraming(): Promise<SeasonCardFraming> {
  const row = await readDocument()
  return row ? decodeDocument(row) : { revision: 0, cards: {} }
}

type FramingChanges = Omit<SeasonCardFraming, 'revision'>

/** Both initial creation and replacement are conditional. */
async function updateFraming(expectedRevision: number, change: (current: SeasonCardFraming) => FramingChanges): Promise<SeasonCardFraming> {
  const row = await readDocument()
  const current = row ? decodeDocument(row) : { revision: 0, cards: {} }
  if (current.revision !== expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) return conflict()
  const next = decodeSeasonCardFraming({ ...change(current), revision: current.revision + 1 })
  if (!next) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid season card framing.')
  const document = { id: ID, userId: PARTITION, kind: KIND, framing: next, ttl: -1 }
  try {
    if (row) {
      await withCosmosRetry(() => container().item(ID, PARTITION).replace(
        { ...row, ...document }, { accessCondition: { type: 'IfMatch', condition: row._etag } },
      ))
    } else {
      await withCosmosRetry(() => container().items.create(document))
    }
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return conflict()
    throw error
  }
  return next
}

/** Omission preserves an override, while null restores the shared background. */
export async function publishSeasonCardFraming(outfitId: string, framing: CardFraming, expectedRevision: number,
  background?: CardBackground | null): Promise<SeasonCardFraming> {
  if (background !== undefined && background !== null) await requirePublishedBackground(background)
  return updateFraming(expectedRevision, current => {
    const cards = { ...current.cards, [outfitId]: framing }
    if (background === undefined) return { ...current, cards }
    const backgrounds = { ...current.backgrounds }
    if (background === null) delete backgrounds[outfitId]
    else backgrounds[outfitId] = background
    return { ...current, cards, backgrounds }
  })
}

export async function publishSeasonBackground(background: CardBackground, expectedRevision: number): Promise<SeasonCardFraming> {
  await requirePublishedBackground(background)
  return updateFraming(expectedRevision, current => ({ ...current, background }))
}
