import { hasPendingUpdateWrites } from '@/application/updates/updatePersistenceGate'
import { expect, it, vi } from 'vitest'
import type { PendingRankedProof } from '@/application/ports/rankedProofStore'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { IndexedDbRankedProofStore } from '@/infrastructure/storage/indexedDbRankedProofStore'

type Callback = () => void

function key(owner: string, sessionId: string) {
  return JSON.stringify([owner, sessionId])
}

function transactionFixture(rows: Map<string, unknown>) {
  const pending = new Map(rows)
  const requests: Callback[] = []
  let aborted = false

  function queue<T>(perform: () => T) {
    const request: { result?: T; onsuccess?: Callback } = {}
    requests.push(() => {
      request.result = perform()
      request.onsuccess?.()
    })
    return request
  }

  const objectStore = {
    index: () => ({
      getAll: (owner: string) => queue(() => [...pending.values()].filter(row =>
        typeof row === 'object' && row !== null && 'owner' in row && row.owner === owner).map(row => structuredClone(row))),
    }),
    get: (lookup: string[]) => queue(() => structuredClone(pending.get(JSON.stringify(lookup)))),
    add: (proof: PendingRankedProof) => queue(() => {
      const address = key(proof.owner, proof.session.sessionId)
      if (pending.has(address)) throw new Error('Duplicate proof key.')
      pending.set(address, structuredClone(proof))
    }),
    delete: (lookup: string[]) => queue(() => pending.delete(JSON.stringify(lookup))),
  }
  const transaction = {
    error: null as DOMException | null,
    onabort: undefined as Callback | undefined,
    oncomplete: undefined as Callback | undefined,
    objectStore: () => objectStore,
    runRequests() {
      while (!aborted && requests.length) requests.shift()?.()
    },
    commit() {
      transaction.runRequests()
      if (aborted) return
      rows.clear()
      for (const [address, row] of pending) rows.set(address, row)
      transaction.oncomplete?.()
    },
    abort() {
      aborted = true
      transaction.onabort?.()
    },
  }
  return transaction
}

type TransactionFixture = ReturnType<typeof transactionFixture>

function databaseFixture() {
  const rows = new Map<string, unknown>()
  let upgrade = true
  let nextTransaction: ((transaction: TransactionFixture) => void) | undefined
  const createIndex = vi.fn()
  const db = {
    createObjectStore: vi.fn(() => ({ createIndex })),
    close: vi.fn(),
    transaction: vi.fn(() => {
      const pending = transactionFixture(rows)
      const listener = nextTransaction
      nextTransaction = undefined
      if (listener) listener(pending)
      else queueMicrotask(() => pending.commit())
      return pending
    }),
  }
  const open = vi.fn(() => {
    const request = { result: db, onupgradeneeded: undefined as Callback | undefined, onsuccess: undefined as Callback | undefined }
    queueMicrotask(() => {
      if (upgrade) {
        upgrade = false
        request.onupgradeneeded?.()
      }
      request.onsuccess?.()
    })
    return request
  })
  const factory = { open } as unknown as IDBFactory
  function pauseNextTransaction(): Promise<TransactionFixture> {
    return new Promise(resolve => { nextTransaction = resolve })
  }
  return { store: new IndexedDbRankedProofStore(factory), factory, db, open, rows, createIndex, pauseNextTransaction }
}

const otherId = 'b21e4d60-4cb9-4da5-9dcb-2bd776086e56'
const first: PendingRankedProof = { owner: '111', scope: 'public', controls: [[120, 0, 1, 0, 0]], session: {
  sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', trackId: 'a'.repeat(64), revision: 'b'.repeat(64), physicsVersion: 'c'.repeat(64),
  setup: { car: 'blue', laps: 1, seed: 32 }, issuedAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000,
} }
const address = key(first.owner, first.session.sessionId)

it('reopens multiple sessions and keeps proofs in their own player partition', async () => {
  const { store, factory, open, db, createIndex } = databaseFixture()
  expect(open).not.toHaveBeenCalled()
  const second: PendingRankedProof = { ...first, scope: 'owned', session: { ...first.session, sessionId: otherId } }
  const other: PendingRankedProof = { ...first, owner: `guest_${'c'.repeat(32)}` }
  await store.save(first)
  await store.save(second)
  await store.save(other)
  const reopened = new IndexedDbRankedProofStore(factory)
  expect(await reopened.list(first.owner)).toEqual([first, second])
  expect(await reopened.list(other.owner)).toEqual([other])
  await reopened.remove(first)
  expect(await reopened.list(first.owner)).toEqual([second])
  expect(await reopened.list(other.owner)).toEqual([other])
  expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('proofs', { keyPath: ['owner', 'session.sessionId'] })
  expect(createIndex).toHaveBeenCalledExactlyOnceWith('owner', 'owner')
})

it('makes identical saves idempotent and preserves the original proof across collisions and stale removal', async () => {
  const { store, rows } = databaseFixture()
  await store.save(first)
  await store.save(structuredClone(first))
  const nextScope: PendingRankedProof = { ...first, scope: 'owned' }
  const nextControls: PendingRankedProof = { ...first, controls: [[120, 1, 1, 0, 0]] }
  const nextSession = { ...first, session: { ...first.session, setup: { ...first.session.setup, seed: 33 } } }
  for (const conflicting of [nextScope, nextControls, nextSession]) {
    await expect(store.save(conflicting)).rejects.toThrow('already saved')
    await store.remove(conflicting)
  }
  expect([...rows.values()]).toEqual([first])
  await store.remove(first)
  await store.remove(first)
  expect(await store.list(first.owner)).toEqual([])
})

it('reads valid rows alongside corrupted or newer data without rewriting the unreadable rows', async () => {
  const { store, rows } = databaseFixture()
  const newer = { ...first, version: 2 }
  const broken = { ...first, session: { ...first.session, sessionId: otherId }, controls: [[MAX_REPLAY_TICKS + 1, 0, 1, 0, 0]] }
  const valid = { ...first, session: { ...first.session, sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e57' } }
  rows.set(address, newer)
  rows.set(key(first.owner, otherId), broken)
  await store.save(valid)
  expect(await store.list(first.owner)).toEqual([valid])
  await expect(store.save(first)).rejects.toThrow('already saved')
  await store.remove(first)
  expect(rows.get(address)).toEqual(newer)
  expect(rows.get(key(first.owner, otherId))).toEqual(broken)
})

it('rejects unsupported fields and invalid session metadata before opening storage', async () => {
  const { store, open } = databaseFixture()
  const extra = { ...first, accountEpoch: 3 }
  const badRevision = { ...first, session: { ...first.session, revision: 'invalid' } }
  await expect(store.save(extra)).rejects.toThrow('Invalid stored ranked proof.')
  await expect(store.save(badRevision)).rejects.toThrow('Invalid ranked race setup.')
  expect(open).not.toHaveBeenCalled()
})

it('does not report a successful save until commit and propagates a write abort', async () => {
  const { store, db, rows, pauseNextTransaction } = databaseFixture()
  const nextTransaction = pauseNextTransaction()
  const saving = store.save(first)
  expect(hasPendingUpdateWrites()).toBe(true)
  const resolved = vi.fn()
  const settled = saving.then(resolved, () => undefined)
  const transaction = await nextTransaction
  transaction.runRequests()
  await Promise.resolve()
  expect(resolved).not.toHaveBeenCalled()
  expect(rows.size).toBe(0)
  expect(db.transaction).toHaveBeenCalledExactlyOnceWith('proofs', 'readwrite', { durability: 'strict' })
  const failure = new DOMException('Quota exceeded', 'QuotaExceededError')
  transaction.error = failure
  transaction.abort()
  await expect(saving).rejects.toBe(failure)
  await settled
  expect(hasPendingUpdateWrites()).toBe(false)
  expect(rows.size).toBe(0)
  expect(db.close).toHaveBeenCalledOnce()
  await store.save(first)
  expect(await store.list(first.owner)).toEqual([first])
})
