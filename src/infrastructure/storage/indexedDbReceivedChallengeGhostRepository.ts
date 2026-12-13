import { mergeReceivedGhostCollections, receivedGhostEvictions, type ReceivedChallengeGhost, type ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { TrackId } from '@/domain/model'

const DATABASE = 'trackforge-received-challenge-ghosts'
const STORE = 'ghosts'
const TRACK_INDEX = 'owner-track'
const COURSE_INDEX = 'track'

/** Replays are large; keep them out of the hydrated track library and personal ghost bank. */
export class IndexedDbReceivedChallengeGhostRepository implements ReceivedChallengeGhostStore {
  private revision = 0

  syncRevision(): number { return this.revision }
  private constructor(private readonly db: IDBDatabase) {
    db.onversionchange = () => db.close()
  }

  static open(factory: IDBFactory = indexedDB): Promise<IndexedDbReceivedChallengeGhostRepository> {
    return new Promise((resolve, reject) => {
      const request = factory.open(DATABASE, 2)
      let blocked = false
      request.onupgradeneeded = event => {
        const store = event.oldVersion === 0
          ? request.result.createObjectStore(STORE, { keyPath: ['owner', 'trackId', 'messageId'] })
          : request.transaction?.objectStore(STORE)
        if (!store) throw new Error('Missing received ghost upgrade transaction.')
        if (event.oldVersion === 0) store.createIndex(TRACK_INDEX, ['owner', 'trackId'])
        store.createIndex(COURSE_INDEX, 'trackId')
      }
      request.onblocked = () => {
        blocked = true
        reject(new Error('Received ghost storage is blocked by another game window.'))
      }
      request.onerror = () => reject(request.error ?? new Error('Could not open received ghost storage.'))
      request.onsuccess = () => {
        if (blocked) request.result.close()
        else resolve(new IndexedDbReceivedChallengeGhostRepository(request.result))
      }
    })
  }

  list(owner: string, trackId: TrackId): Promise<readonly ReceivedChallengeGhost[]> {
    return new Promise((resolve, reject) => {
      const request: IDBRequest<ReceivedChallengeGhost[]> = this.db.transaction(STORE, 'readonly')
        .objectStore(STORE).index(TRACK_INDEX).getAll([owner, trackId])
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Could not read received ghosts.'))
    })
  }

  /** Upsert and eviction commit together; concurrent windows cannot exceed the cap. */
  put(ghost: ReceivedChallengeGhost, activeMessageId?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      let failure: unknown
      let changed = false
      transaction.oncomplete = () => { if (changed) this.revision++; resolve() }
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Received ghost write aborted.'))
      const request: IDBRequest<ReceivedChallengeGhost[]> = store.index(TRACK_INDEX).getAll([ghost.owner, ghost.trackId])
      request.onsuccess = () => {
        try {
          const evictions = receivedGhostEvictions(request.result, ghost, activeMessageId)
          const previous = request.result.find(row => row.messageId === ghost.messageId)
          if (previous?.content === ghost.content && !evictions.length) return
          for (const id of evictions) store.delete([ghost.owner, ghost.trackId, id])
          store.put(ghost)
          changed = true
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
    })
  }

  /** Move both course caches in one transaction; never expose another account's replay. */
  moveTrack(from: TrackId, to: TrackId, protectedMessageId?: string): Promise<void> {
    if (from === to) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const index = store.index(COURSE_INDEX)
      const source: IDBRequest<ReceivedChallengeGhost[]> = index.getAll(from)
      const target: IDBRequest<ReceivedChallengeGhost[]> = index.getAll(to)
      let failure: unknown
      tx.oncomplete = () => { this.revision++; resolve() }
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Received ghost migration aborted.'))
      target.onsuccess = () => {
        try {
          const rows = [...source.result, ...target.result]
          const merged = mergeReceivedGhostCollections(rows, to, protectedMessageId)
          for (const row of rows) store.delete([row.owner, row.trackId, row.messageId])
          for (const row of merged) store.put(row)
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
    })
  }

  close(): void { this.db.close() }
}
