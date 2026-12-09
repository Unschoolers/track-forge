import { receivedGhostEvictions, type ReceivedChallengeGhost, type ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { TrackId } from '@/domain/model'

const DATABASE = 'trackforge-received-challenge-ghosts'
const STORE = 'ghosts'
const TRACK_INDEX = 'owner-track'

/** Replays are large; keep them out of the hydrated track library and personal ghost bank. */
export class IndexedDbReceivedChallengeGhostRepository implements ReceivedChallengeGhostStore {
  private constructor(private readonly db: IDBDatabase) {
    db.onversionchange = () => db.close()
  }

  static open(factory: IDBFactory = indexedDB): Promise<IndexedDbReceivedChallengeGhostRepository> {
    return new Promise((resolve, reject) => {
      const request = factory.open(DATABASE, 1)
      let blocked = false
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: ['owner', 'trackId', 'messageId'] })
        store.createIndex(TRACK_INDEX, ['owner', 'trackId'])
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
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Received ghost write aborted.'))
      const request: IDBRequest<ReceivedChallengeGhost[]> = store.index(TRACK_INDEX).getAll([ghost.owner, ghost.trackId])
      request.onsuccess = () => {
        try {
          const evictions = receivedGhostEvictions(request.result, ghost, activeMessageId)
          for (const id of evictions) store.delete([ghost.owner, ghost.trackId, id])
          store.put(ghost)
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
    })
  }

  close(): void { this.db.close() }
}
