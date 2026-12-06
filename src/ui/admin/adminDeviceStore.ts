/** The private device key is non-extractable and structured-cloned by IndexedDB.
 * Neither Google credentials nor access bearer tokens are persisted. */
export interface RememberedAdminDevice {
  id: string
  privateKey: CryptoKey
  expiresAt: number
}
export interface AdminDeviceStore {
  load(): Promise<RememberedAdminDevice | undefined>
  save(device: RememberedAdminDevice): Promise<void>
  remove(id: string): Promise<void>
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('trackforge-admin-device-v1', 1)
    request.onupgradeneeded = () => { request.result.createObjectStore('device') }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Admin storage unavailable.'))
    request.onblocked = () => reject(new Error('Admin storage is blocked by another tab.'))
  })
}
async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('device', mode)
      const request = operation(tx.objectStore('device'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error ?? new Error('Admin storage transaction failed.'))
      tx.onerror = () => reject(tx.error ?? new Error('Admin storage transaction failed.'))
    })
  } finally { db.close() }
}
export const browserAdminDeviceStore: AdminDeviceStore = {
  async load() {
    const device: unknown = await transaction('readonly', store => store.get('current'))
    if (device === undefined) return undefined
    if (!device || typeof device !== 'object') throw new Error('Invalid saved admin device.')
    const row = device as Partial<RememberedAdminDevice>
    if (typeof row.id !== 'string' || !/^admin-[a-f0-9]{32}$/.test(row.id) ||
        typeof row.expiresAt !== 'number' || !Number.isSafeInteger(row.expiresAt) ||
        !(row.privateKey instanceof CryptoKey) || row.privateKey.type !== 'private' || row.privateKey.extractable ||
        row.privateKey.algorithm.name !== 'ECDSA' || !row.privateKey.usages.includes('sign')) throw new Error('Invalid saved admin device.')
    return { id: row.id, expiresAt: row.expiresAt, privateKey: row.privateKey }
  },
  async save(device) { await transaction('readwrite', store => store.put(device, 'current')) },
  async remove(id) {
    await transaction('readwrite', store => {
      const request = store.get('current')
      request.onsuccess = () => { if (request.result?.id === id) store.delete('current') }
      return request
    })
  },
}
