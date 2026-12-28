import { decodeStudioLifecycle, type StudioLifecycle } from '@/domain/contentStudio/catalogLifecycle'
import { MAX_LAYERED_RIG_BYTES, validLayeredRigSourceKey } from '@/presentation/racerMotion/layeredRigFormat'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>

export interface RacerRigCloudMetadata {
  readonly key: string
  readonly sourceSha256: string
  readonly revision: string
  readonly state: 'draft' | 'published'
  readonly updatedAt: number
  readonly lifecycle?: StudioLifecycle
  readonly publishedRevision?: string
}

export interface RacerRigCloudRecord extends RacerRigCloudMetadata {
  readonly bytes: Uint8Array<ArrayBuffer>
}

export interface RacerRigCloudClient {
  read(key: string, sourceSha256: string): Promise<RacerRigCloudRecord | undefined>
  publish(key: string, sourceSha256: string, bytes: Uint8Array<ArrayBuffer>, expectedRevision: string | null): Promise<RacerRigCloudMetadata>
}

export interface RacerRigStatusClient {
  status(keys: readonly string[]): Promise<readonly RacerRigCloudMetadata[]>
}

const ROUTE = 'racer-rigs'
const SHA256 = /^[a-f0-9]{64}$/
const MAX_SOURCE_KEY = 240
const STATUS_BATCH_KEYS = 64
const STATUS_BATCH_RECORDS = 256
const TRIPLET = 3
const QUARTET = 4
const DOUBLE_PADDING = 2
const ENCODE_CHUNK_BYTES = 24_576 // Divisible by 3; keeps the argument list safely bounded.
const DECODE_CHUNK_CHARS = 32_768 // Divisible by 4.
const MAX_BASE64_CHARS = Math.ceil(MAX_LAYERED_RIG_BYTES / TRIPLET) * QUARTET
const HEX_RADIX = 16
const HEX_DIGITS = 2

function assertRigIdentity(key: string, sourceSha256: string): void {
  if (!key.length || key.length > MAX_SOURCE_KEY || !SHA256.test(sourceSha256)) throw new Error('Invalid rig artwork identity.')
}

function revision(value: unknown): string {
  if (typeof value !== 'string' || !SHA256.test(value)) throw new Error('Invalid rig revision.')
  return value
}

function assertArchiveSize(size: number): void {
  if (size < 1 || size > MAX_LAYERED_RIG_BYTES) throw new Error('Rig archive must be between 1 byte and 32 MiB.')
}

function encodeArchive(bytes: Uint8Array<ArrayBuffer>): string {
  assertArchiveSize(bytes.byteLength)
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += ENCODE_CHUNK_BYTES) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + ENCODE_CHUNK_BYTES))))
  }
  return chunks.join('')
}

function archiveLength(value: unknown): number {
  if (typeof value !== 'string' || value.length > MAX_BASE64_CHARS ||
    value.length % QUARTET !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Invalid rig archive encoding.')
  const padding = value.endsWith('==') ? DOUBLE_PADDING : value.endsWith('=') ? 1 : 0
  const size = value.length / QUARTET * TRIPLET - padding
  assertArchiveSize(size)
  return size
}

function decodeArchive(archive: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(archiveLength(archive))
  let target = 0
  for (let offset = 0; offset < archive.length; offset += DECODE_CHUNK_CHARS) {
    const decoded = atob(archive.slice(offset, offset + DECODE_CHUNK_CHARS))
    for (let i = 0; i < decoded.length; i++) bytes[target++] = decoded.charCodeAt(i)
  }
  if (target !== bytes.length) throw new Error('Invalid rig archive length.')
  return bytes
}

async function archiveRevision(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, byte => byte.toString(HEX_RADIX).padStart(HEX_DIGITS, '0')).join('')
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid rig response.')
  return Object.fromEntries(Object.entries(value))
}

function responseRecord(value: unknown): Record<string, unknown> | undefined {
  const response = object(value)
  return response.record === null ? undefined : object(response.record)
}

function metadata(record: Record<string, unknown>, key: string, sourceSha256: string): RacerRigCloudMetadata {
  if (record.key !== key || record.sourceSha256 !== sourceSha256) throw new Error('Unexpected rig artwork identity.')
  const currentRevision = revision(record.revision)
  const publishedRevision = record.publishedRevision === undefined ? undefined : revision(record.publishedRevision)
  const { state, updatedAt } = record
  if ((state !== 'draft' && state !== 'published') || typeof updatedAt !== 'number' ||
    !Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new Error('Invalid rig state.')
  if ((state === 'published') !== (currentRevision === publishedRevision)) {
    throw new Error('Invalid published rig revision.')
  }
  const lifecycle = decodeStudioLifecycle(record.lifecycle)
  return { key, sourceSha256, ...(lifecycle ? { lifecycle } : {}), revision: currentRevision, state, updatedAt, ...(publishedRevision ? { publishedRevision } : {}) }
}

function expectRevision(record: RacerRigCloudMetadata, expectedRevision: string): RacerRigCloudMetadata {
  if (record.revision !== expectedRevision) throw new Error('Unexpected rig revision. Reload to check the saved version.')
  return record
}

export function requiredMetadata(value: unknown, key: string, sourceSha256: string): RacerRigCloudMetadata {
  const record = responseRecord(value)
  if (!record) throw new Error('Missing saved rig.')
  return metadata(record, key, sourceSha256)
}

function statusMetadata(value: unknown, keys: ReadonlySet<string>): RacerRigCloudMetadata {
  const record = object(value)
  const { key, sourceSha256 } = record
  if (typeof key !== 'string' || !keys.has(key) || typeof sourceSha256 !== 'string' || !SHA256.test(sourceSha256)) {
    throw new Error('Unexpected rig artwork identity.')
  }
  if ('archive' in record || 'bytes' in record) throw new Error('Unexpected rig archive in status response.')
  return metadata(record, key, sourceSha256)
}

function statusRecords(value: unknown, keys: readonly string[]): readonly RacerRigCloudMetadata[] {
  const { records } = object(value)
  if (!Array.isArray(records) || records.length > STATUS_BATCH_RECORDS) throw new Error('Invalid rig status response.')
  const requested = new Set(keys)
  const identities = new Set<string>()
  return records.map(record => {
    const meta = statusMetadata(record, requested)
    const identity = JSON.stringify([meta.key, meta.sourceSha256])
    if (identities.has(identity)) throw new Error('Duplicate rig status identity.')
    identities.add(identity)
    return meta
  })
}

async function readStatuses(request: Request, keys: readonly string[]): Promise<readonly RacerRigCloudMetadata[]> {
  if (!keys.every(validLayeredRigSourceKey) || new Set(keys).size !== keys.length) throw new Error('Invalid rig status keys.')
  const records: RacerRigCloudMetadata[] = []
  for (let offset = 0; offset < keys.length; offset += STATUS_BATCH_KEYS) {
    const batch = keys.slice(offset, offset + STATUS_BATCH_KEYS)
    const response = await request({ action: 'status', keys: batch }, ROUTE)
    records.push(...statusRecords(response, batch))
  }
  return records
}

export function createRacerRigCloudClient(request: Request): RacerRigCloudClient & RacerRigStatusClient {
  return {
    status: keys => readStatuses(request, keys),
    async read(key, sourceSha256) {
      assertRigIdentity(key, sourceSha256)
      const record = responseRecord(await request({ action: 'read', key, sourceSha256 }, ROUTE))
      if (!record) return undefined
      const meta = metadata(record, key, sourceSha256)
      if (typeof record.archive !== 'string') throw new Error('Missing rig archive.')
      const bytes = decodeArchive(record.archive)
      expectRevision(meta, await archiveRevision(bytes))
      return { ...meta, bytes }
    },
    async publish(key, sourceSha256, bytes, expectedRevision) {
      assertRigIdentity(key, sourceSha256)
      if (expectedRevision !== null) revision(expectedRevision)
      const archive = encodeArchive(bytes)
      const digest = await archiveRevision(bytes)
      const value = await request({ action: 'publish', key, sourceSha256, archive, expectedRevision }, ROUTE)
      const meta = expectRevision(requiredMetadata(value, key, sourceSha256), digest)
      if (meta.state !== 'published') throw new Error('Could not confirm rig publication. Reload to check the published version.')
      return meta
    },
  }
}
