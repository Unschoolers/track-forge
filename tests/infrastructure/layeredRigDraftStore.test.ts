import { describe, expect, it, vi } from 'vitest'
import {
  createLayeredRigDraftStore,
  MAX_LAYERED_RIG_DRAFT_BYTES,
} from '../../src/infrastructure/storage/layeredRigDraftStore'

type Callback = () => void
interface FakeRequest<T> {
  result: T
  error: DOMException | null
  onerror?: Callback
  onsuccess?: Callback
}

function fakeTransaction(records: Map<string, unknown>) {
  let commit: Callback | undefined
  let request: FakeRequest<unknown>
  const transaction = {
    error: null as DOMException | null,
    oncomplete: undefined as Callback | undefined,
    onabort: undefined as Callback | undefined,
    onerror: undefined as Callback | undefined,
    objectStore: () => ({
      get(key: string) {
        request = { result: structuredClone(records.get(key)), error: null }
        return request
      },
      put(value: ArrayBuffer, key: string) {
        commit = () => records.set(key, structuredClone(value))
        request = { result: key, error: null }
        return request
      },
      delete(key: string) {
        commit = () => records.delete(key)
        request = { result: undefined, error: null }
        return request
      },
    }),
    finish() {
      request.onsuccess?.()
      commit?.()
      transaction.oncomplete?.()
    },
    abort() {
      transaction.onabort?.()
    },
    fail() {
      request.error = new DOMException('Quota exceeded', 'QuotaExceededError')
      request.onerror?.()
      transaction.onerror?.()
      transaction.onabort?.()
    },
  }
  return transaction
}

function memoryFactory(autoCommit = true) {
  const records = new Map<string, unknown>()
  const transactions: ReturnType<typeof fakeTransaction>[] = []
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    transaction: vi.fn(() => {
      const transaction = fakeTransaction(records)
      transactions.push(transaction)
      if (autoCommit) queueMicrotask(() => transaction.finish())
      return transaction
    }),
  }
  const open = vi.fn(() => {
    const request = {
      result: database,
      error: null as DOMException | null,
      onsuccess: undefined as Callback | undefined,
      onerror: undefined as Callback | undefined,
      onblocked: undefined as Callback | undefined,
    }
    queueMicrotask(() => request.onsuccess?.())
    return request
  })
  return {
    factory: { open } as unknown as IDBFactory,
    open,
    records,
    transactions,
    database,
  }
}

describe('layered rig draft storage', () => {
  it('saves independently, replaces one exact key, and removes only that key', async () => {
    const { factory, database, open } = memoryFactory()
    const store = createLayeredRigDraftStore(factory)
    const first = 'upload:one@1'
    const second = 'upload:one@2'
    expect(await store.load(first)).toBeUndefined()
    const bytes = new Uint8Array([99, 1, 2, 99])
    const saving = store.save(first, bytes.subarray(1, 3))
    bytes.fill(0)
    await saving
    await store.save(second, new Uint8Array([3]))
    const reopenedStore = createLayeredRigDraftStore(factory)
    expect(await reopenedStore.load(first)).toEqual(new Uint8Array([1, 2]))
    await reopenedStore.save(first, new Uint8Array([4, 5]))
    expect(await store.load(first)).toEqual(new Uint8Array([4, 5]))
    await store.remove(first)
    expect(await store.load(first)).toBeUndefined()
    expect(await store.load(second)).toEqual(new Uint8Array([3]))
    expect(open).toHaveBeenCalledWith('wheeligans-layered-rig-drafts-v1', 1)
    expect(database.transaction).toHaveBeenCalledWith('drafts', 'readwrite')
    expect(database.close).toHaveBeenCalledTimes(open.mock.calls.length)
  })

  it('atomically deletes only a matching device archive in a readwrite transaction', async () => {
    const { factory, records, database } = memoryFactory()
    const store = createLayeredRigDraftStore(factory)
    records.set('a', new Uint8Array([3, 4]).buffer)
    expect(await store.removeMatching('a', new Uint8Array([1, 2]))).toBe(false)
    expect(records.get('a')).toEqual(new Uint8Array([3, 4]).buffer)
    expect(await store.removeMatching('a', new Uint8Array([3, 4]), () => false)).toBe(false)
    expect(records.get('a')).toEqual(new Uint8Array([3, 4]).buffer)
    expect(await store.removeMatching('a', new Uint8Array([3, 4]))).toBe(true)
    expect(records.has('a')).toBe(false)
    expect(database.transaction).toHaveBeenCalledTimes(3)
    expect(database.transaction).toHaveBeenLastCalledWith('drafts', 'readwrite')
  })

  it('waits for the transaction to commit before resolving a write', async () => {
    const { factory, transactions, records } = memoryFactory(false)
    const saved = vi.fn()
    const saving = createLayeredRigDraftStore(factory)
      .save('a', new Uint8Array([1]))
      .then(saved)
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    expect(saved).not.toHaveBeenCalled()
    expect(records.has('a')).toBe(false)
    transactions[0]?.finish()
    await saving
    expect(saved).toHaveBeenCalledOnce()
  })

  it('rejects an aborted transaction and preserves the old archive', async () => {
    const { factory, transactions, records, database } = memoryFactory(false)
    records.set('a', new Uint8Array([1]).buffer)
    const saving = createLayeredRigDraftStore(factory).save('a', new Uint8Array([2]))
    const rejected = expect(saving).rejects.toThrow('transaction aborted')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    transactions[0]?.abort()
    await rejected
    expect(records.get('a')).toEqual(new Uint8Array([1]).buffer)
    expect(database.close).toHaveBeenCalledOnce()
  })

  it('propagates a request failure rather than reporting a successful save', async () => {
    const { factory, records, transactions } = memoryFactory(false)
    const saving = createLayeredRigDraftStore(factory).save('a', new Uint8Array([2]))
    const rejected = expect(saving).rejects.toThrow('Quota exceeded')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    transactions[0]?.fail()
    await rejected
    expect(records.has('a')).toBe(false)
  })

  it('rejects blocked opens and closes the eventual database connection', async () => {
    const { factory, database, open } = memoryFactory()
    const store = createLayeredRigDraftStore(factory)
    const loading = store.load('a')
    const rejected = expect(loading).rejects.toThrow('blocked')
    open.mock.results[0]?.value.onblocked?.()
    await rejected
    expect(database.close).toHaveBeenCalledOnce()
    expect(database.transaction).not.toHaveBeenCalled()
  })

  it('rejects invalid sizes and empty keys without accessing storage', async () => {
    const { factory, open } = memoryFactory()
    const store = createLayeredRigDraftStore(factory)
    await expect(store.save('a', new Uint8Array(0))).rejects.toThrow('32 MiB')
    await expect(store.save('a', new Uint8Array(MAX_LAYERED_RIG_DRAFT_BYTES + 1))).rejects.toThrow(
      '32 MiB',
    )
    await expect(store.load('')).rejects.toThrow('artwork key')
    expect(open).not.toHaveBeenCalled()
  })

  it('reports unavailable storage only when an operation is attempted', async () => {
    vi.stubGlobal('indexedDB', undefined)
    try {
      const store = createLayeredRigDraftStore()
      await expect(store.load('a')).rejects.toThrow('unavailable')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects malformed bytes previously stored in the database', async () => {
    const { factory, records } = memoryFactory()
    records.set('a', { bad: true })
    const store = createLayeredRigDraftStore(factory)
    await expect(store.load('a')).rejects.toThrow('Invalid saved layered rig draft')
  })
})

it('refuses to overwrite a concurrent device draft during an editor save', async () => {
  const { factory } = memoryFactory()
  const store = createLayeredRigDraftStore(factory)
  const first = new Uint8Array([1]), second = new Uint8Array([2])
  await store.save('car', first, null)
  await expect(store.save('car', second, null)).rejects.toThrow(/another tab/)
  await store.save('car', second, first)
  await expect(store.save('car', first, first)).rejects.toThrow(/another tab/)
  expect(await store.load('car')).toEqual(second)
})
