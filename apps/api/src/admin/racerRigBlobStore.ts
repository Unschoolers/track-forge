import { MAX_LAYERED_RIG_BYTES } from '../../../../src/presentation/racerMotion/layeredRigFormat.js'
import { createStoredZip, type ZipEntry } from '../../../../src/infrastructure/export/storedZip.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { ensureDocumentFits } from '../infrastructure/compressedContent.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { hashRigBytes, validRigRevision } from './racerRigArchive.js'

const CHUNK_BYTES = 1_000_000 // base64 ~1.34 MB, safely below the 1.8 MB item guard
const MAX_ENTRIES = 32
const MAX_CHUNK_CHARS = 1_333_336
export const rigContainer = () => cosmosContainer(getConfig(), 'inbox')
interface BlobRef { readonly sha256: string; readonly bytes: number }
interface EntryRef extends BlobRef { readonly name: string }
interface Address { readonly id: string; readonly userId: string; readonly kind: string; readonly ttl: -1 }
interface BlobMarker extends Address { readonly ref: BlobRef }
interface BlobChunk extends Address { readonly data: string }
interface ArchiveRevision extends Address { readonly revision: string; readonly entries: readonly EntryRef[] }

export async function rigDocument<T extends { id: string }>(partition: string, id: string): Promise<T | undefined> {
  try { return (await withCosmosRetry(() => rigContainer().item(id, partition).read<T>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

function validBlob(ref: BlobRef): boolean {
  return validRigRevision(ref.sha256) && Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && ref.bytes <= MAX_LAYERED_RIG_BYTES
}
function address(partition: string, id: string, kind: string): Address {
  return { id, userId: partition, kind, ttl: -1 }
}
function sameAddress(actual: Address, expected: Address): boolean {
  return actual.id === expected.id && actual.userId === expected.userId && actual.kind === expected.kind && actual.ttl === -1
}

async function immutable<T extends Address>(document: T, matches: (actual: T) => boolean): Promise<void> {
  ensureDocumentFits(document)
  try { await withCosmosRetry(() => rigContainer().items.create(document)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const existing = await rigDocument<T>(document.userId, document.id)
    if (!existing || !sameAddress(existing, document) || !matches(existing)) throw new Error('Conflicting rig archive data.')
  }
}

const blobId = (ref: BlobRef): string => `blob-${ref.sha256}`
const revisionId = (revision: string): string => `revision-${revision}`
const sameBlob = (actual: BlobRef, expected: BlobRef): boolean => actual.sha256 === expected.sha256 && actual.bytes === expected.bytes

function chunkAddress(partition: string, ref: BlobRef, index: number): Address {
  return address(partition, `${blobId(ref)}-${index}`, 'racer-rig-chunk')
}
function blobAddress(partition: string, ref: BlobRef): Address {
  return address(partition, blobId(ref), 'racer-rig-blob')
}

async function writeBlob(partition: string, bytes: Uint8Array): Promise<BlobRef> {
  const ref = { sha256: hashRigBytes(bytes), bytes: bytes.length }
  if (!validBlob(ref)) throw new Error('Invalid rig image blob.')
  const marker = blobAddress(partition, ref)
  const existing = await rigDocument<BlobMarker>(partition, marker.id)
  if (existing) {
    if (!sameAddress(existing, marker) || !sameBlob(existing.ref, ref)) throw new Error('Invalid rig blob marker.')
    return ref
  }
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    const data = Buffer.from(bytes.subarray(offset, offset + CHUNK_BYTES)).toString('base64')
    const chunk: BlobChunk = { ...chunkAddress(partition, ref, offset / CHUNK_BYTES), data }
    await immutable(chunk, row => row.data === data)
  }
  // Only committed markers are reused on subsequent saves. Interrupted chunks have deterministic addresses and can be retried.
  await immutable<BlobMarker>({ ...marker, ref }, row => sameBlob(row.ref, ref))
  return ref
}

async function readChunk(partition: string, ref: BlobRef, offset: number): Promise<Buffer> {
  const expected = chunkAddress(partition, ref, offset / CHUNK_BYTES)
  const row = await rigDocument<BlobChunk>(partition, expected.id)
  if (!row || !sameAddress(row, expected) || typeof row.data !== 'string' || row.data.length > MAX_CHUNK_CHARS) throw new Error('Rig archive chunk is missing.')
  const bytes = Buffer.from(row.data, 'base64')
  if (bytes.length !== Math.min(CHUNK_BYTES, ref.bytes - offset) || bytes.toString('base64') !== row.data) throw new Error('Invalid rig archive chunk.')
  return bytes
}

async function readBlob(partition: string, ref: BlobRef): Promise<Buffer> {
  if (!validBlob(ref)) throw new Error('Invalid rig blob reference.')
  const output = Buffer.alloc(ref.bytes)
  for (let offset = 0; offset < ref.bytes; offset += CHUNK_BYTES) {
    const bytes = await readChunk(partition, ref, offset)
    bytes.copy(output, offset)
  }
  if (hashRigBytes(output) !== ref.sha256) throw new Error('Invalid rig archive checksum.')
  return output
}

function verifyRevision(row: ArchiveRevision, expected: Address, revision: string) {
  if (!sameAddress(row, expected) || row.revision !== revision || !Array.isArray(row.entries) || !row.entries.length ||
      row.entries.length > MAX_ENTRIES || row.entries.some(ref => !validBlob(ref) || typeof ref.name !== 'string') ||
      row.entries.reduce((total, ref) => total + ref.bytes, 0) > MAX_LAYERED_RIG_BYTES) throw new Error('Invalid rig archive revision.')
}

export async function writeRigRevision(partition: string, revision: string, entries: readonly ZipEntry[]): Promise<void> {
  const expected = address(partition, revisionId(revision), 'racer-rig-revision')
  const existing = await rigDocument<ArchiveRevision>(partition, expected.id)
  if (existing) { verifyRevision(existing, expected, revision); return }
  const refs: EntryRef[] = []
  for (const entry of entries) refs.push({ name: entry.name, ...await writeBlob(partition, entry.bytes) })
  await immutable<ArchiveRevision>({ ...expected, revision, entries: refs }, row =>
    row.revision === revision && row.entries.length === refs.length && row.entries.every((ref, index) => {
      const expectedRef = refs[index]
      return expectedRef !== undefined && ref.name === expectedRef.name && sameBlob(ref, expectedRef)
    }))
}

export async function readRigRevision(partition: string, revision: string): Promise<string> {
  const expected = address(partition, revisionId(revision), 'racer-rig-revision')
  const row = await rigDocument<ArchiveRevision>(partition, expected.id)
  if (!row) throw new Error('Rig archive revision is missing.')
  verifyRevision(row, expected, revision)
  const entries: ZipEntry[] = []
  for (const ref of row.entries) entries.push({ name: ref.name, bytes: await readBlob(partition, ref) })
  const archive = createStoredZip(entries)
  if (archive.length > MAX_LAYERED_RIG_BYTES || hashRigBytes(archive) !== revision) throw new Error('Invalid rig archive revision checksum.')
  return Buffer.from(archive).toString('base64')
}
