const DATABASE_NAME = 'wheeligans-layered-rig-drafts-v1'
const DATABASE_VERSION = 1
const STORE_NAME = 'drafts'
export const MAX_LAYERED_RIG_DRAFT_BYTES = 32 * 1024 * 1024

export interface LayeredRigDraftStore {
  load(key: string): Promise<Uint8Array<ArrayBuffer> | undefined>
  save(key: string, bytes: Uint8Array<ArrayBuffer>, expected?: Uint8Array<ArrayBuffer> | null): Promise<void>
  remove(key: string): Promise<void>
  removeMatching(key: string, expected: Uint8Array<ArrayBuffer>, isCurrent?: () => boolean): Promise<boolean>
}

function assertKey(key: string): void {
  if (!key.length) throw new Error('Layered rig artwork key is required.')
}

function assertSize(size: number): void {
  if (size === 0 || size > MAX_LAYERED_RIG_DRAFT_BYTES) {
    throw new Error('Layered rig draft must be between 1 byte and 32 MiB.')
  }
}

function createStore(database: IDBDatabase): void {
  if (!database.objectStoreNames.contains(STORE_NAME)) {
    database.createObjectStore(STORE_NAME)
  }
}

function openDatabase(factory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new Error('Device-local layered rig storage is unavailable.'))
      return
    }
    const request = factory.open(DATABASE_NAME, DATABASE_VERSION)
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(new Error('Layered rig storage is blocked by another open editor. Close it and retry.'))
    }
    request.onupgradeneeded = () => {
      try {
        createStore(request.result)
      } catch (error) {
        request.transaction?.abort()
        reject(error)
      }
    }
    request.onerror = () => reject(request.error ?? new Error('Could not open layered rig storage.'))
    request.onsuccess = () => {
      const database = request.result
      if (blocked) {
        database.close()
        return
      }
      database.onversionchange = () => database.close()
      resolve(database)
    }
  })
}

function runTransaction<T>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode)
    let request: IDBRequest<T>
    try {
      request = operation(transaction.objectStore(STORE_NAME))
    } catch (error) {
      transaction.abort()
      reject(error)
      return
    }
    let requestError: DOMException | null = null
    request.onerror = () => {
      requestError = request.error
    }
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () =>
      reject(transaction.error ?? requestError ?? new Error('Layered rig draft transaction aborted.'))
    transaction.onerror = () =>
      reject(transaction.error ?? requestError ?? new Error('Layered rig draft transaction failed.'))
  })
}

function matchesDraft(value: unknown, expected: Uint8Array<ArrayBuffer>): boolean {
  if (!(value instanceof ArrayBuffer)) return false
  const bytes = new Uint8Array(value)
  return bytes.length === expected.length && bytes.every((byte, index) => byte === expected[index])
}

export function createLayeredRigDraftStore(factory?: IDBFactory): LayeredRigDraftStore {
  async function withStore<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const database = await openDatabase(factory ?? globalThis.indexedDB)
    try {
      return await runTransaction(database, mode, operation)
    } finally {
      database.close()
    }
  }

  return {
    async load(key) {
      assertKey(key)
      const value: unknown = await withStore('readonly', (store) => store.get(key))
      if (value === undefined) return undefined
      if (!(value instanceof ArrayBuffer)) throw new Error('Invalid saved layered rig draft.')
      assertSize(value.byteLength)
      return new Uint8Array(value)
    },
    async save(key, bytes, expected) {
      assertKey(key)
      assertSize(bytes.byteLength)
      const copy = bytes.slice().buffer
      if (expected === undefined) {
        await withStore('readwrite', store => store.put(copy, key))
        return
      }
      let conflict = false
      await withStore('readwrite', store => {
        const read = store.get(key)
        read.onsuccess = () => {
          const value: unknown = read.result
          conflict = expected === null ? value !== undefined : !matchesDraft(value, expected)
          if (!conflict) store.put(copy, key)
        }
        return read
      })
      if (conflict) throw new Error('Local draft changed in another tab. Reload before saving.')
    },
    async remove(key) {
      assertKey(key)
      await withStore('readwrite', (store) => store.delete(key))
    },
    async removeMatching(key, expected, isCurrent = () => true) {
      assertKey(key)
      assertSize(expected.byteLength)
      const copy = expected.slice()
      let matched = false
      await withStore('readwrite', (store) => {
        const read = store.get(key)
        read.onsuccess = () => {
          if (!isCurrent()) return
          const value: unknown = read.result
          if (value === undefined) { matched = true; return }
          if (!matchesDraft(value, copy)) return
          store.delete(key)
          matched = true
        }
        return read
      })
      return matched
    },
  }
}
