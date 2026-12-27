import { hash, stable } from './contentHash.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isConflictError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { decodeRigArchive, validRigRevision, type RigIdentity, type RigRecord } from './racerRigArchive.js'
import { rigContainer, rigDocument, readRigRevision, writeRigRevision } from './racerRigBlobStore.js'

const sourcePartition = (source: RigIdentity): string => `admin-racer-rigs-v1-${hash(stable([source.key, source.sourceSha256]))}`
const HEAD_ID = 'head'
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
async function readHead(source: RigIdentity): Promise<Head | undefined> {
  const partition = sourcePartition(source)
  const row = await rigDocument<Head>(partition, HEAD_ID)
  if (!row) return undefined
  if (row.id !== HEAD_ID || row.userId !== partition || row.kind !== 'racer-rig-head' || row.ttl !== -1 || !row._etag ||
      !validRecord(row.record, source)) throw new Error('Invalid rig head.')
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
