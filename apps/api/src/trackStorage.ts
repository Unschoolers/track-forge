import { ManagedIdentityCredential } from '@azure/identity'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './http.js'
import { digest, MAX_TRACK_BYTES, type TrackBackupRevision, type TrackBackupStore, type TrackBlobStore } from './trackBackup.js'

export function cosmosTrackMetadata(config: ApiConfig): TrackBackupStore {
  const container = cosmosContainer(config, 'tracks')
  return {
    async read(trackId, revision) {
      try {
        const result = await withCosmosRetry(() => container.item(revision, trackId).read<TrackBackupRevision>())
        return result.resource ?? null
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async list(userId, cursor) {
      // Cross-partition metadata-only query; partition key stays /trackId.
      // Never accept a userId filter from the HTTP caller.
      const iterator = container.items.query<TrackBackupRevision>({
        query: "SELECT c.id, c.trackId, c.userId, c.localTrackId, c.kind, c.name, c.revision, c.formatVersion, c.bytes, c.createdAt FROM c WHERE c.userId = @userId AND c.kind = @kind ORDER BY c.createdAt DESC",
        parameters: [{ name: "@userId", value: userId }, { name: "@kind", value: "private-track-revision" }],
      }, { maxItemCount: 25, ...(cursor ? { continuationToken: cursor } : {}) })
      const page = await iterator.fetchNext()
      return { items: page.resources, ...(page.continuationToken ? { cursor: page.continuationToken } : {}) }
    },
    async create(metadata) {
      try { await container.items.create({ ...metadata }) }
      catch (error) { if (!isConflictError(error)) throw error }
    },
  }
}

const credential = new ManagedIdentityCredential()
/** Managed identity REST adapter. No SAS, account keys, or caller-controlled host. */
export function privateTrackBlobs(): TrackBlobStore {
  return privateJsonBlobs('tracks', MAX_TRACK_BYTES)
}

export function privateJsonBlobs(container: 'tracks' | 'ghosts', maximumBytes: number): TrackBlobStore {
  const account = process.env.TRACKFORGE_TRACK_STORAGE_ACCOUNT ?? ''
  if (!/^[a-z0-9]{3,24}$/.test(account)) throw new HttpError(503, 'Private blob storage is not configured.')
  const base = 'https://' + account + '.blob.core.windows.net/' + container + '/'
  async function request(key: string, init: RequestInit): Promise<Response> {
    if (!/^[a-f0-9]{64}\/[a-f0-9]{64}\.json$/.test(key)) throw new Error('Invalid track blob key.')
    const token = await credential.getToken('https://storage.azure.com/.default')
    if (!token) throw new Error('Storage identity unavailable.')
    return fetch(base + key, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { ...init.headers, Authorization: 'Bearer ' + token.token,
        'x-ms-version': '2023-11-03', 'x-ms-date': new Date().toUTCString() } })
  }
  const read = async (key: string): Promise<string | null> => {
    const response = await request(key, { method: 'GET' })
    if (response.status === 404) return null
    if (!response.ok) throw new Error('Track blob read failed: ' + response.status)
    if (Number(response.headers.get('content-length')) > maximumBytes) throw new Error('Oversized track blob.')
    const content = await response.text()
    if (Buffer.byteLength(content, 'utf8') > maximumBytes) throw new Error('Oversized track blob.')
    return content
  }
  return {
    read,
    async createOnly(key, content) {
      if (Buffer.byteLength(content, 'utf8') > maximumBytes) throw new HttpError(413, 'Blob payload is too large.')
      const response = await request(key, { method: 'PUT', body: content,
        headers: { 'If-None-Match': '*', 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/json; charset=utf-8' } })
      if (response.status === 201) return
      if (response.status === 409 || response.status === 412) {
        const stored = await read(key)
        if (stored !== null && digest(stored) === digest(content)) return
      }
      throw new Error('Track blob create failed: ' + response.status)
    },
  }
}
