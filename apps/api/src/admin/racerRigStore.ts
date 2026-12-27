import { hash, stable } from './contentHash.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isConflictError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { decodeRigArchive, validRigArtworkKey, validRigRevision, type RigIdentity, type RigRecord } from './racerRigArchive.js'
import { rigContainer, rigDocument, readRigRevision, writeRigRevision } from './racerRigBlobStore.js'

const sourcePartition = (source: RigIdentity): string => `admin-racer-rigs-v1-${hash(stable([source.key, source.sourceSha256]))}`
const HEAD_ID = 'head'
const MAX_STATUS_KEYS = 64
const MAX_STATUS_RECORDS = 256
interface Head {
  readonly id: string
  readonly userId: string
  readonly kind: 'racer-rig-head'
  readonly record: RigRecord
  readonly ttl: -1
  readonly _etag?: string
}
function conflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Rig has changed. Reload the saved artwork before retrying.')
}
function validState(record: RigRecord): boolean {
  if (record.state === 'published') return record.publishedRevision === record.revision
  return record.state === 'draft' && (record.publishedRevision === undefined ||
    (validRigRevision(record.publishedRevision) && record.publishedRevision !== record.revision))
}
function validRecord(record: RigRecord, source: RigIdentity): boolean {
  return record.key === source.key && record.sourceSha256 === source.sourceSha256 && validRigRevision(record.revision) &&
    Number.isSafeInteger(record.updatedAt) && record.updatedAt >= 0 && validState(record)
}
function matchingWrite(latest: RigRecord | undefined, revision: string, state: RigRecord['state']): RigRecord | undefined {
  if (latest?.revision === revision && (state === 'draft' || latest.state === 'published')) return latest
  return undefined
}
function validateHead(row: Head, source: RigIdentity): void {
  if (row.id !== HEAD_ID || row.userId !== sourcePartition(source) || row.kind !== 'racer-rig-head' || row.ttl !== -1 || !row._etag ||
      !row.record || !validRecord(row.record, source)) throw new Error('Invalid rig head.')
}
async function readHead(source: RigIdentity): Promise<Head | undefined> {
  const row = await rigDocument<Head>(sourcePartition(source), HEAD_ID)
  if (row) validateHead(row, source)
  return row
}
async function writeHead(source: RigIdentity, previous: Head | undefined, record: RigRecord): Promise<RigRecord> {
  const userId = sourcePartition(source)
  const next: Head = { id: HEAD_ID, userId, kind: 'racer-rig-head', record, ttl: -1 }
  try {
    if (previous?._etag) {
      const etag = previous._etag
      await withCosmosRetry(() => rigContainer().item(HEAD_ID, userId).replace(next, { accessCondition: { type: 'IfMatch', condition: etag } }))
    } else await withCosmosRetry(() => rigContainer().items.create(next))
  } catch (error) {
    if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    const latest = await readHead(source)
    return matchingWrite(latest?.record, record.revision, record.state) ?? conflict()
  }
  return record
}

function statusKeys(input: unknown): readonly string[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_STATUS_KEYS ||
    !input.every(validRigArtworkKey) || new Set(input).size !== input.length) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig status artwork keys.')
  }
  return input
}

function statusRecord(row: Head, keys: ReadonlySet<string>): RigRecord {
  const record = row.record
  if (!record || !validRigArtworkKey(record.key) || !keys.has(record.key) || !validRigRevision(record.sourceSha256)) {
    throw new Error('Invalid rig status head.')
  }
  const { key, sourceSha256, revision, state, updatedAt, publishedRevision } = record
  validateHead(row, { key, sourceSha256 })
  return { key, sourceSha256, revision, state, updatedAt, ...(publishedRevision ? { publishedRevision } : {}) }
}

/** Owner gallery status is metadata-only, including prior publication pointers and all source hashes. */
export async function readRacerRigStatuses(input: unknown): Promise<readonly RigRecord[]> {
  const keys = statusKeys(input)
  const keyParameters = keys.map((value, index) => ({ name: `@key${index}`, value }))
  const query = {
    query: `SELECT TOP @limit c.id, c.userId, c.kind, c.ttl, c._etag, c.record FROM c
      WHERE c.id = @id AND c.kind = @kind AND c.record.key IN (${keyParameters.map(parameter => parameter.name).join(', ')})`,
    parameters: [{ name: '@limit', value: MAX_STATUS_RECORDS + 1 }, { name: '@id', value: HEAD_ID },
      { name: '@kind', value: 'racer-rig-head' }, ...keyParameters],
  }
  const result = await withCosmosRetry(() => rigContainer().items.query<Head>(query).fetchAll())
  if (result.resources.length > MAX_STATUS_RECORDS) throw new Error('Too many rig status records.')
  const requested = new Set(keys)
  const records = result.resources.map(row => statusRecord(row, requested))
  if (new Set(records.map(sourcePartition)).size !== records.length) throw new Error('Duplicate rig status head.')
  return records
}

export async function readRacerRig(source: RigIdentity) {
  const head = await readHead(source)
  if (!head) return undefined
  return { ...head.record, archive: await readRigRevision(sourcePartition(source), head.record.revision) }
}

/** Game reads never follow the draft revision, even when a newer draft exists. */
export async function readPublishedRacerRig(source: RigIdentity): Promise<string | undefined> {
  const revision = (await readHead(source))?.record.publishedRevision
  return revision ? readRigRevision(sourcePartition(source), revision) : undefined
}

function archiveRecord(source: RigIdentity, revision: string, publishedRevision: string | undefined): RigRecord {
  return {
    ...source, revision, state: publishedRevision === revision ? 'published' : 'draft', updatedAt: Date.now(),
    ...(publishedRevision ? { publishedRevision } : {}),
  }
}

async function writeArchive(
  source: RigIdentity, input: unknown, expectedRevision: unknown, state: RigRecord['state'],
): Promise<RigRecord> {
  if (expectedRevision !== null && !validRigRevision(expectedRevision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid expected rig revision.')
  const { entries, revision } = await decodeRigArchive(source, input)
  const previous = await readHead(source)
  const latest = previous?.record
  const alreadyWritten = matchingWrite(latest, revision, state)
  if (alreadyWritten) return alreadyWritten
  if ((latest?.revision ?? null) !== expectedRevision) return conflict()
  await writeRigRevision(sourcePartition(source), revision, entries)
  const publishedRevision = state === 'published' ? revision : latest?.publishedRevision
  return writeHead(source, previous, archiveRecord(source, revision, publishedRevision))
}

// Keep the previous editor's draft action during the admin/API deployment transition.
export function saveRacerRig(source: RigIdentity, input: unknown, expectedRevision: unknown): Promise<RigRecord> {
  return writeArchive(source, input, expectedRevision, 'draft')
}

export function publishRacerRigArchive(source: RigIdentity, input: unknown, expectedRevision: unknown): Promise<RigRecord> {
  return writeArchive(source, input, expectedRevision, 'published')
}

export async function publishRacerRig(source: RigIdentity, revision: unknown): Promise<RigRecord> {
  if (!validRigRevision(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig revision.')
  const previous = await readHead(source)
  if (!previous || previous.record.revision !== revision) return conflict()
  if (previous.record.state === 'published') return previous.record
  return writeHead(source, previous, { ...previous.record, state: 'published', publishedRevision: revision, updatedAt: Date.now() })
}
