import { decodeRacerPersonalityRecord, type RacerPersonalityRecord } from '../../../../src/domain/contentStudio/racerPersonality.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PARTITION = 'admin-racer-personality-v1'
const KIND = 'racer-personality'
const container = () => cosmosContainer(getConfig(), 'inbox')

interface PersonalityDocument extends RacerPersonalityRecord {
  readonly userId: string
  readonly kind: string
  readonly ttl: number
  readonly _etag: string
}

function revisionConflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Racer personality changed. Reload and try again.')
}

async function readDocument(id: string): Promise<PersonalityDocument | undefined> {
  try {
    return (await withCosmosRetry(() => container().item(id, PARTITION).read<PersonalityDocument>())).resource
  } catch (error) {
    if (isNotFoundError(error)) return undefined
    throw error
  }
}

function readRecord(id: string, row: PersonalityDocument | undefined): RacerPersonalityRecord {
  if (!row) return { id, revision: 0, personality: null }
  if (row.id !== id || row.userId !== PARTITION || row.kind !== KIND || typeof row._etag !== 'string' || !row._etag) {
    throw new Error('Invalid stored racer personality.')
  }
  return decodeRacerPersonalityRecord({ id, revision: row.revision, personality: row.personality })
}

export async function readRacerPersonality(id: string): Promise<RacerPersonalityRecord> {
  return readRecord(id, await readDocument(id))
}

export async function publishRacerPersonality(update: RacerPersonalityRecord): Promise<RacerPersonalityRecord> {
  const { id, revision: expectedRevision, personality } = update
  const row = await readDocument(id)
  const current = readRecord(id, row)
  if (current.revision !== expectedRevision || expectedRevision === Number.MAX_SAFE_INTEGER) return revisionConflict()
  const next = { id, revision: expectedRevision + 1, personality }
  const document = { ...next, userId: PARTITION, kind: KIND, ttl: -1 }
  try {
    if (row) {
      await withCosmosRetry(() => container().item(id, PARTITION).replace(document, {
        accessCondition: { type: 'IfMatch', condition: row._etag },
      }))
    } else {
      await withCosmosRetry(() => container().items.create(document))
    }
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return revisionConflict()
    throw error
  }
  return next
}
