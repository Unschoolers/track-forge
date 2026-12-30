import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLAYGROUND_NAME_LIMIT } from '@/application/ports/playgroundStore'
import { starterLevel } from '@/domain/playground/levels'
import type { PlaygroundLevel } from '@/domain/playground/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { IndexedDbPlaygroundStore } from '@/infrastructure/storage/indexedDbPlaygroundStore'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

type Callback = () => void

function memoryTransaction(records: Map<number, unknown>, nextKey: () => number) {
  const pending = new Map(records)
  const requests: Callback[] = []
  let aborted = false

  function queue<T>(read: () => T) {
    const request: { result?: T; onsuccess?: Callback } = {}
    requests.push(() => {
      request.result = read()
      request.onsuccess?.()
    })
    return request
  }

  const transaction = {
    error: null as DOMException | null,
    oncomplete: undefined as Callback | undefined,
    onabort: undefined as Callback | undefined,
    objectStore: () => ({
      getAll: () => queue(() => [...pending.keys()].sort((left, right) => left - right).map(key => structuredClone(pending.get(key)))),
      get: (key: number) => queue(() => structuredClone(pending.get(key))),
      add(value: Record<string, unknown>) {
        const copy = structuredClone(value)
        return queue(() => {
          const id = nextKey()
          pending.set(id, { ...copy, id })
          return id
        })
      },
      put(value: Record<string, unknown>) {
        const copy = structuredClone(value)
        return queue(() => {
          const id = copy.id
          if (typeof id !== 'number') throw new Error('Missing saved ID.')
          pending.set(id, copy)
          return id
        })
      },
      delete: (key: number) => queue(() => pending.delete(key)),
    }),
    abort() {
      aborted = true
      transaction.onabort?.()
    },
    runNext() {
      requests.shift()?.()
    },
    finish() {
      while (!aborted && requests.length > 0) transaction.runNext()
      if (aborted) return
      records.clear()
      for (const [key, value] of pending) records.set(key, value)
      transaction.oncomplete?.()
    },
  }
  return transaction
}

function memoryFactory(autoCommit = true) {
  const records = new Map<number, unknown>()
  const transactions: ReturnType<typeof memoryTransaction>[] = []
  let sequence = 0
  const database = {
    close: vi.fn(),
    transaction: vi.fn(() => {
      const transaction = memoryTransaction(records, () => {
        sequence = Math.max(sequence, ...records.keys()) + 1
        return sequence
      })
      transactions.push(transaction)
      if (autoCommit) queueMicrotask(() => transaction.finish())
      return transaction
    }),
  }
  const open = vi.fn(() => {
    const request = { result: database, onsuccess: undefined as Callback | undefined }
    queueMicrotask(() => request.onsuccess?.())
    return request
  })
  vi.stubGlobal('indexedDB', { open })
  return { open, database, records, transactions }
}

const starter = starterLevel('coin-rush', 'grass')

function authoredLevel(): PlaygroundLevel {
  const track = splitStage()
  return {
    track: {
      ...track,
      points: track.points.map(point => ({ ...point, decoration: 'curbs' })),
      terrain: { cellSize: 32, cells: [{ column: 10, row: 20, kind: 'hill', level: 2 }] },
      lighting: 'night',
      environmentId: 'cityscape',
      cityscapeAppearance: {
        texturePaint: [{ x: -1, y: 0, data: 'B'.padEnd(PAINT_SAMPLES, 'A') }],
        sceneryZones: [{ x: 0, y: 0, kind: 'city-park', density: 50, seed: 0 }],
      },
    },
    rules: { kind: 'coin-rush', coins: [{ x: 20, y: 600 }, { x: 200, y: 36 }] },
  }
}

describe('local Playground storage', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it.each(['time-bomb', 'coin-rush', 'precision-jump'] as const)('reopens the %s starter with its course and objectives', async kind => {
    memoryFactory()
    const original = starterLevel(kind, 'grass')
    const saved = await new IndexedDbPlaygroundStore().create(kind, original)
    const [reopened] = await new IndexedDbPlaygroundStore().list()
    expect(reopened).toEqual(saved)
    expect(reopened?.level.rules).toEqual(original.rules)
    expect(courseIdentity(requireFixture(reopened).level.track)).toBe(courseIdentity(original.track))
  })

  it('keeps the initial fuse and each checkpoint grant in driving order', async () => {
    memoryFactory()
    const { track } = starterLevel('time-bomb', 'grass')
    const rules = { kind: 'time-bomb', seconds: 2, bonus: 5, gateSeconds: [7, 9, 4] } as const
    await new IndexedDbPlaygroundStore().create('Quick fuse', { track, rules })
    const [reopened] = await new IndexedDbPlaygroundStore().list()
    expect(reopened?.level.rules).toEqual(rules)
  })

  it.each([
    ['coin-rush', 93] as const,
    ['precision-jump', 117] as const,
  ])('round trips a custom %s duration', async (kind, seconds) => {
    memoryFactory()
    const original = starterLevel(kind, 'grass')
    const level: PlaygroundLevel = { ...original, rules: { ...original.rules, seconds } }
    const saved = await new IndexedDbPlaygroundStore().create(kind, level)
    const [reopened] = await new IndexedDbPlaygroundStore().list()
    expect(reopened).toEqual(saved)
    expect(reopened?.level.rules).toEqual(level.rules)
  })

  it.each(['coin-rush', 'precision-jump'] as const)('keeps an older %s level without a duration unchanged', async kind => {
    memoryFactory()
    const original = starterLevel(kind, 'grass')
    expect(original.rules).not.toHaveProperty('seconds')
    const saved = await new IndexedDbPlaygroundStore().create(kind, original)
    const [reopened] = await new IndexedDbPlaygroundStore().list()
    expect(reopened).toEqual(saved)
    expect(reopened?.level.rules).toEqual(original.rules)
    expect(reopened?.level.rules).not.toHaveProperty('seconds')
  })

  it('round trips an editor draft with a branch, terrain and appearance', async () => {
    memoryFactory()
    const level = authoredLevel()
    await new IndexedDbPlaygroundStore().create('Editor draft', level)
    const [reopened] = await new IndexedDbPlaygroundStore().list()
    expect(reopened?.level).toMatchObject(level)
    expect(courseIdentity(requireFixture(reopened).level.track)).toBe(courseIdentity(level.track))
  })

  it('keeps separate immutable snapshots in save order and removes exactly one', async () => {
    const { open } = memoryFactory()
    const store = new IndexedDbPlaygroundStore()
    expect(open).not.toHaveBeenCalled()
    const now = vi.spyOn(Date, 'now').mockReturnValue(400)
    try {
      const coins = [{ x: 10, y: 40 }]
      const level: PlaygroundLevel = { track: starter.track, rules: { kind: 'coin-rush', coins } }
      const saving = store.create(' Arena ', level)
      coins.push({ x: 20, y: 50 })
      const first = await saving
      const second = await store.create('Arena', level)
      expect(open).toHaveBeenCalledWith('wheeligans-playground', 1)
      expect(first).toMatchObject({ name: 'Arena', createdAt: 400, level: { rules: { coins: [{ x: 10, y: 40 }] } } })
      expect(second.id).not.toBe(first.id)
      expect(await store.list()).toEqual([second, first])
      await store.remove(first.id)
      expect(await store.list()).toEqual([second])
    } finally {
      now.mockRestore()
    }
  })

  it('updates an existing save in place, increments its generation, and rejects stale edits', async () => {
    memoryFactory()
    const store = new IndexedDbPlaygroundStore()
    const first = await store.create('Arena', starter)
    const changed = { ...starter, rules: { kind: 'coin-rush', seconds: 81, coins: [{ x: 20, y: 50 }] } } as const
    const updated = await store.update(first, 'Edited arena', changed)
    expect(updated).toMatchObject({ id: first.id, draftKey: first.draftKey, generation: 2, name: 'Edited arena' })
    expect(await store.list()).toEqual([updated])
    await expect(store.update(first, 'Stale edit', starter)).rejects.toThrow('changed in another window')
    expect(await store.list()).toEqual([updated])
  })

  it('adds draft identity on the first update of an older local record', async () => {
    const { records } = memoryFactory()
    const store = new IndexedDbPlaygroundStore()
    const saved = await store.create('Legacy arena', starter)
    const legacy = { ...records.get(Number(saved.id)) as Record<string, unknown> }
    delete legacy.draftKey
    delete legacy.generation
    records.set(Number(saved.id), legacy)
    const [listed] = await store.list()
    expect(listed).not.toHaveProperty('draftKey')
    expect(listed).not.toHaveProperty('generation')
    const updated = await store.update(requireFixture(listed), 'Legacy edited', starter)
    expect(updated).toMatchObject({ id: saved.id, name: 'Legacy edited', generation: 1 })
    expect(updated.draftKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  })

  it('stores incomplete objectives and empty course geometry as local drafts', async () => {
    memoryFactory()
    const base = starterLevel('coin-rush', 'grass')
    const level: PlaygroundLevel = {
      track: { ...base.track, points: [] },
      rules: { kind: 'coin-rush', coins: [] },
    }
    const saved = await new IndexedDbPlaygroundStore().create('Incomplete draft', level)
    expect(await new IndexedDbPlaygroundStore().list()).toEqual([saved])
    const jump = starterLevel('precision-jump', 'grass')
    const incompleteJump: PlaygroundLevel = {
      track: { ...jump.track, points: [] },
      rules: { kind: 'precision-jump', unplaced: true, target: { x: 0, y: 0 } },
    }
    const jumpDraft = await new IndexedDbPlaygroundStore().create('Unplaced jump target', incompleteJump)
    expect(await new IndexedDbPlaygroundStore().list()).toContainEqual(jumpDraft)
  })

  it('checks save names and validates track and objective data before opening storage', async () => {
    const { open } = memoryFactory()
    const store = new IndexedDbPlaygroundStore()
    await expect(store.create('  ', starter)).rejects.toThrow('Playground name')
    await expect(store.create('a'.repeat(PLAYGROUND_NAME_LIMIT + 1), starter)).rejects.toThrow('Playground name')
    await expect(store.create('Arena', { ...starter, rules: { kind: 'coin-rush', coins: [{ x: Infinity, y: 0 }] } })).rejects.toThrow('Invalid Playground')
    await expect(store.create('Arena', { ...starter, track: { ...starter.track, name: '' } })).rejects.toThrow('Invalid Playground')
    expect(open).not.toHaveBeenCalled()
    await expect(store.create(` ${'a'.repeat(PLAYGROUND_NAME_LIMIT)} `, starter)).resolves.toMatchObject({ name: 'a'.repeat(PLAYGROUND_NAME_LIMIT) })
  })

  it('preserves unreadable and newer records while keeping readable saves available', async () => {
    const { records } = memoryFactory()
    const store = new IndexedDbPlaygroundStore()
    const first = await store.create('Arena', starter)
    const newer = { ...first, id: 2, version: 2 }
    const unreadable = { ...first, id: 3, version: 1, level: { ...starter, track: null } }
    records.set(newer.id, newer)
    records.set(unreadable.id, unreadable)
    const added = await store.create('Another arena', starter)
    expect(await store.list()).toEqual([added, first])
    await expect(store.remove(String(newer.id))).rejects.toThrow('could not be read')
    await expect(store.remove(String(unreadable.id))).rejects.toThrow('could not be read')
    expect(records.get(newer.id)).toEqual(newer)
    expect(records.get(unreadable.id)).toEqual(unreadable)
  })

  it('waits for commit and reports a failed transaction without persisting the save', async () => {
    const { records, transactions, database } = memoryFactory(false)
    const saved = vi.fn()
    const saving = new IndexedDbPlaygroundStore().create('Arena', starter).then(saved)
    const failure = expect(saving).rejects.toThrow('Quota exceeded')
    await vi.waitFor(() => expect(transactions).toHaveLength(1))
    const transaction = requireFixture(transactions[0])
    transaction.runNext()
    await Promise.resolve()
    expect(saved).not.toHaveBeenCalled()
    expect(records.size).toBe(0)
    transaction.error = new DOMException('Quota exceeded', 'QuotaExceededError')
    transaction.abort()
    await failure
    expect(records.size).toBe(0)
    expect(database.close).toHaveBeenCalledOnce()
  })
})
