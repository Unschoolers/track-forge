import type { SavedChallengeReply, SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'

const DATABASE = 'trackforge-challenge-replies'
const STORE = 'replies'

/** Large signed tracks are kept outside localStorage. Each operation is transactionally committed. */
export class IndexedDbChallengeReplyRepository implements SavedChallengeReplyStore {
  private database(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1)
      let blocked = false
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'operationId' })
      request.onblocked = () => { blocked = true; reject(new Error('Saved reply storage is blocked.')) }
      request.onerror = () => reject(request.error ?? new Error('Could not open saved reply storage.'))
      request.onsuccess = () => {
        if (blocked) request.result.close()
        else resolve(request.result)
      }
    })
  }

  async put(reply: SavedChallengeReply): Promise<void> { await this.write(store => { store.put(reply) }) }
  async remove(operationId: string): Promise<void> { await this.write(store => { store.delete(operationId) }) }

  async list(owner: string): Promise<readonly SavedChallengeReply[]> {
    const db = await this.database()
    try {
      return await new Promise((resolve, reject) => {
        const request: IDBRequest<SavedChallengeReply[]> = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
        request.onsuccess = () => resolve(request.result.filter(reply => reply.version === 1 && reply.owner === owner))
        request.onerror = () => reject(request.error ?? new Error('Could not read saved replies.'))
      })
    } finally { db.close() }
  }

  private async write(enqueue: (store: IDBObjectStore) => void): Promise<void> {
    const db = await this.database()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error ?? new Error('Saved reply write aborted.'))
        try { enqueue(tx.objectStore(STORE)) } catch (error) { tx.abort(); reject(error) }
      })
    } finally { db.close() }
  }
}
