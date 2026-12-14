import type { CloudAccountRequest } from './cloudAccountAccess'
import type { CloudTrackRevision, CloudTrackPage, PersonalSyncKind, PersonalSyncItem, PersonalSyncPage, ReceivedReplayReference } from './cloudProgressWire'
import { object, personalHash, decodePersonalItem, decodePersonalRetirement, isDigest, decodeTrackRevision } from './cloudProgressWire'

/** Private storage and backup protocol. Permission callbacks are evaluated at the request boundary. */
export class CloudStorageClient {
  constructor(private readonly request: CloudAccountRequest, private readonly backupsAllowed: () => boolean,
    private readonly recordsAllowed: () => boolean) {}

  async backupTrack(content: string): Promise<CloudTrackRevision> {
    if (content.length > 2_000_000) throw new Error('Track backup is too large.')
    return this.trackRequest('tracks/backup', { method: 'POST', body: content,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
      async (response, userId) => decodeTrackRevision(await response.json(), userId))
  }

  async listTrackBackups(cursor?: string): Promise<CloudTrackPage> {
    if (cursor && cursor.length > 8192) throw new Error('Invalid track backup cursor.')
    return this.trackRequest(`tracks/library${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`, { method: 'GET' },
      async (response, userId) => {
        const value: unknown = await response.json()
        if (!object(value) || !Array.isArray(value.items) || value.items.length > 25 ||
            (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 8192))) {
          throw new Error('Invalid cloud track library.')
        }
        return { items: value.items.map(item => decodeTrackRevision(item, userId)),
          ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
      })
  }

  async restoreTrackBackup(trackId: string, revision: string): Promise<string> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new Error('Invalid cloud track revision.')
    return this.trackRequest(`tracks/backup?${new URLSearchParams({ trackId, revision })}`, { method: 'GET' },
      async response => {
        const content = await response.text()
        if (content.length > 2_000_000) throw new Error('Track backup is too large.')
        const actual = await personalHash(content)
        if (actual !== revision) throw new Error('Cloud track checksum does not match.')
        return content
      })
  }

  async listPersonal(kind: PersonalSyncKind, cursor?: string, signal?: AbortSignal): Promise<PersonalSyncPage> {
    return this.personalRequest(kind, { pageSize: '100', ...(cursor ? { cursor } : {}) }, { method: 'GET' }, async (response, owner) => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 100 || (value.cursor !== undefined && typeof value.cursor !== 'string')) throw new Error('Invalid sync page.')
      const retirements = value.retirements
      if (retirements !== undefined && (kind !== 'track' || !Array.isArray(retirements) || retirements.length + value.items.length > 100)) throw new Error('Invalid sync retirements.')
      return { items: value.items.map(decodePersonalItem), ...(Array.isArray(retirements) ? { retirements: retirements.map(row => decodePersonalRetirement(row, owner)) } : {}),
        ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
    }, signal)
  }

  async downloadReceivedReplay(reference: ReceivedReplayReference, signal?: AbortSignal): Promise<string> {
    return this.personalRequest('track', { action: 'received-challenge', key: reference.messageId }, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || value.messageId !== reference.messageId || value.hash !== reference.hash ||
          typeof value.content !== 'string' || value.content.length > 6_000_000 || await personalHash(value.content) !== reference.hash) {
        throw new Error('Corrupted received challenge replay.')
      }
      return value.content
    }, signal)
  }

  async uploadPersonal(kind: PersonalSyncKind, key: string, content: string, signal?: AbortSignal, baseHash?: string | null): Promise<PersonalSyncItem> {
    return this.personalRequest(kind, {}, { method: 'POST', body: JSON.stringify({ key, content, ...(baseHash === undefined ? {} : { baseHash }) }), headers: { 'Content-Type': 'application/json' } }, async response => decodePersonalItem(await response.json()), signal)
  }
  async downloadPersonal(kind: PersonalSyncKind, id: string, signal?: AbortSignal, key?: string): Promise<PersonalSyncItem & { content: string }> {
    return this.personalRequest(kind, { id, ...(key === undefined ? {} : { key }) }, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      const item = decodePersonalItem(value)
      if (!object(value) || typeof value.content !== 'string' || value.content.length > 6_000_000 || item.id !== id || (key !== undefined && item.key !== key) || await personalHash(value.content) !== item.hash) throw new Error('Corrupted personal sync content.')
      return { ...item, content: value.content }
    }, signal)
  }
  private personalRequest<T>(kind: PersonalSyncKind, query: Record<string, string>, init: RequestInit, decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal) {
    if (kind !== 'track' && !this.recordsAllowed()) throw new Error('Record synchronization is disabled.')
    return this.trackRequest(`personal-sync?${new URLSearchParams({ kind, ...query })}`, init, decode, signal)
  }
  private async trackRequest<T>(path: string, init: RequestInit,
    decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.backupsAllowed()) throw new Error('Cloud track backup is unavailable. Refresh your account.')
    return this.request(path, init, decode, signal)
  }
}
