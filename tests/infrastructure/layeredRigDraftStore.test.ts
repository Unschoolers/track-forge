import { describe, expect, it, vi } from 'vitest'
import {
  createLayeredRigDraftStore,
  listLayeredRigDraftKeys,
  MAX_LAYERED_RIG_DRAFT_BYTES,
  saveNewLayeredRigDrafts,
} from '../../src/infrastructure/storage/layeredRigDraftStore'

type Callback = () => void
interface FakeRequest<T> {
  result: T
  error: DOMException | null
  onerror?: Callback
  onsuccess?: Callback
}

function fakeTransaction(records: Map<string, unknown>) {
  const pending = new Map(records)
  const requests: { complete: Callback; fail: (error: DOMException) => void }[] = []
  let settled = false
  let transactionError: DOMException | null = null

  function enqueue<T>(execute: () => T): FakeRequest<T | undefined> {
    const request: FakeRequest<T | undefined> = { result: undefined, error: null }
    requests.push({
      complete() {
        request.result = execute()
        request.onsuccess?.()
      },
      fail(error) {
        request.error = error
        request.onerror?.()
      },
    })
    return request
  }

  const transaction = {
    get error() { return transactionError },
    oncomplete: undefined as Callback | undefined,
    onabort: undefined as Callback | undefined,
    onerror: undefined as Callback | undefined,
    objectStore: () => ({
      get: (key: string) => enqueue(() => structuredClone(pending.get(key))),
      getAllKeys: () => enqueue(() => [...pending.keys()]),
      getKey: (key: string) => enqueue(() => pending.has(key) ? key : undefined),
      add(value: ArrayBuffer, key: string) {
        const copy = structuredClone(value)
        return enqueue(() => {
          if (pending.has(key)) throw new DOMException('Draft already exists', 'ConstraintError')
          pending.set(key, copy)
          return key
        })
      },
      put(value: ArrayBuffer, key: string) {
        const copy = structuredClone(value)
        return enqueue(() => { pending.set(key, copy); return key })
      },
      delete: (key: string) => enqueue(() => { pending.delete(key) }),
    }),
    step() {
      if (settled) throw new Error('Transaction is settled')
      const request = requests.shift()
      if (!request) throw new Error('Transaction has no pending request')
      try {
        request.complete()
      } catch (error) {
        if (!(error instanceof DOMException)) throw error
        transactionError = error
        request.fail(error)
        transaction.onerror?.()
        transaction.abort()
      }
    },
    finish() {
      while (!settled && requests.length > 0) transaction.step()
      if (settled) return
      settled = true
      records.clear()
      for (const [key, value] of pending) records.set(key, value)
      transaction.oncomplete?.()
    },
    abort() {
      settled = true
      transaction.onabort?.()
    },
    fail() {
      const request = requests.shift()
      if (!request || settled) throw new Error('Transaction has no pending request')
      transactionError = new DOMException('Quota exceeded', 'QuotaExceededError')
      request.fail(transactionError)
      transaction.onerror?.()
      transaction.abort()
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
  it('lists keys only, without decoding or reading stored archives, in a readonly transaction', async () => {
    const { factory, database, records } = memoryFactory()
    expect(await listLayeredRigDraftKeys(factory)).toEqual([])
    records.set('upload:one@1', new Uint8Array([1]).buffer)
    records.set('upload:one@2', { malformed: true })
    expect(await listLayeredRigDraftKeys(factory)).toEqual(['upload:one@1', 'upload:one@2'])
    expect(database.transaction).toHaveBeenCalledTimes(2)
    expect(database.transaction).toHaveBeenLastCalledWith('drafts', 'readonly')
    expect(database.close).toHaveBeenCalledTimes(2)
    expect(records.size).toBe(2)
  })

  it('reports failed status reads and malformed stored keys', async () => {
    const { factory, records, transactions, database } = memoryFactory(false)
    const loading = listLayeredRigDraftKeys(factory)
    const rejected = expect(loading).rejects.toThrow('Quota exceeded')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    transactions[0]?.fail()
    await rejected
    expect(database.close).toHaveBeenCalledOnce()
    records.set('', new Uint8Array([1]).buffer)
    const malformed = expect(listLayeredRigDraftKeys(factory)).rejects.toThrow('Invalid saved layered rig draft keys')
    await vi.waitFor(() => expect(transactions).toHaveLength(2))
    transactions[1]?.finish()
    await malformed
  })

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

describe('layered rig batch draft storage', () => {
  const current = () => true

  it('saves exact archive ranges in one transaction and returns keys after commit', async () => {
    const { factory, transactions, records, database } = memoryFactory(false)
    const bytes = new Uint8Array([99, 1, 2, 3, 99])
    const saved = vi.fn()
    const saving = saveNewLayeredRigDrafts(new Map([
      ['one', bytes.subarray(1, 3)],
      ['two', bytes.subarray(3, 4)],
    ]), current, factory).then(saved)
    bytes.fill(0)
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    expect(database.transaction).toHaveBeenCalledExactlyOnceWith('drafts', 'readwrite')
    expect(saved).not.toHaveBeenCalled()
    expect(records.size).toBe(0)
    transactions[0]?.finish()
    await saving
    expect(saved).toHaveBeenCalledExactlyOnceWith(['one', 'two'])
    expect(records.get('one')).toEqual(new Uint8Array([1, 2]).buffer)
    expect(records.get('two')).toEqual(new Uint8Array([3]).buffer)
  })

  it('skips existing device drafts on import and re-import', async () => {
    const { factory } = memoryFactory()
    const store = createLayeredRigDraftStore(factory)
    await store.save('one', new Uint8Array([1]))
    const drafts = new Map([
      ['one', new Uint8Array([2])],
      ['two', new Uint8Array([3])],
    ])
    await expect(saveNewLayeredRigDrafts(drafts, current, factory)).resolves.toEqual(['two'])
    drafts.set('two', new Uint8Array([4]))
    await expect(saveNewLayeredRigDrafts(drafts, current, factory)).resolves.toEqual([])
    expect(await store.load('one')).toEqual(new Uint8Array([1]))
    expect(await store.load('two')).toEqual(new Uint8Array([3]))
  })

  it('rejects cancellation before creating a write transaction', async () => {
    const { factory, open, database } = memoryFactory()
    const drafts = new Map([['one', new Uint8Array([1])]])
    let active = false
    const isCurrent = () => active
    await expect(saveNewLayeredRigDrafts(drafts, isCurrent, factory)).rejects.toThrow('cancelled')
    expect(open).not.toHaveBeenCalled()
    active = true
    const saving = saveNewLayeredRigDrafts(drafts, isCurrent, factory)
    active = false
    await expect(saving).rejects.toThrow('cancelled')
    expect(database.transaction).not.toHaveBeenCalled()
    expect(database.close).toHaveBeenCalledOnce()
  })

  it('rolls back staged writes after cancellation', async () => {
    const { factory, transactions, records } = memoryFactory(false)
    const drafts = new Map([
      ['one', new Uint8Array([1])],
      ['two', new Uint8Array([2])],
    ])
    let active = true
    const saving = saveNewLayeredRigDrafts(drafts, () => active, factory)
    const rejected = expect(saving).rejects.toThrow('cancelled')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    const [transaction] = transactions
    transaction?.step()
    transaction?.step()
    transaction?.step()
    active = false
    transaction?.finish()
    await rejected
    expect(records.size).toBe(0)
  })

  it('rolls back staged writes on storage failure and preserves existing drafts', async () => {
    const { factory, transactions, records } = memoryFactory(false)
    records.set('one', new Uint8Array([9]).buffer)
    const drafts = new Map([
      ['one', new Uint8Array([1])],
      ['two', new Uint8Array([2])],
      ['three', new Uint8Array([3])],
    ])
    const saving = saveNewLayeredRigDrafts(drafts, current, factory)
    const rejected = expect(saving).rejects.toThrow('Quota exceeded')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    const [transaction] = transactions
    transaction?.step()
    transaction?.step()
    transaction?.step()
    transaction?.step()
    transaction?.fail()
    await rejected
    expect(records).toEqual(new Map([['one', new Uint8Array([9]).buffer]]))
  })
})
