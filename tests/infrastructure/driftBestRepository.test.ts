import { describe, expect, it } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import { BrowserDriftBestRepository } from '@/infrastructure/storage/driftBestRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>()
  failRead = false
  failWrite = false

  get(key: string): string | null {
    return this.values.get(key) ?? null
  }

  getChecked(key: string) {
    return this.failRead ? { ok: false as const } : { ok: true as const, value: this.get(key) }
  }

  set(key: string, value: string): boolean {
    if (this.failWrite) return false
    this.values.set(key, value)
    return true
  }

  remove(key: string): boolean {
    return this.values.delete(key)
  }
}

const target = { key: '["course-1","red",1]', seconds: 60 }
const keyFor = (owner: string, key = target.key) =>
  `${STORAGE_KEYS.adminDriftBests}:${encodeURIComponent(owner)}:${encodeURIComponent(key)}`

describe('BrowserDriftBestRepository', () => {
  it('stores validated owner and target scoped versioned bests and reloads them', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    const result = repository.record('admin-a', target, { score: 0, elapsed: 59.5 })

    expect(result).toEqual({ best: { score: 0, elapsed: 59.5 }, improved: true })
    expect(repository.load('admin-a', target)).toEqual(result.best)
    expect(repository.load('admin-b', target)).toBeNull()
    expect(repository.load('admin-a', { ...target, key: '["course-2","red",1]' })).toBeNull()
    expect(JSON.parse(storage.get(keyFor('admin-a')) ?? '')).toEqual({ version: 1, best: result.best })
  })

  it('keeps the current durable result for lower scores and exact ties without writing', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    repository.record('admin-a', target, { score: 120, elapsed: 40 })
    const saved = storage.get(keyFor('admin-a'))

    expect(repository.record('admin-a', target, { score: 119, elapsed: 39 })).toEqual({
      best: { score: 120, elapsed: 40 }, improved: false,
    })
    expect(repository.record('admin-a', target, { score: 120, elapsed: 40 })).toEqual({
      best: { score: 120, elapsed: 40 }, improved: false,
    })
    expect(storage.get(keyFor('admin-a'))).toBe(saved)
    expect(repository.record('admin-a', target, { score: 120, elapsed: 39 }).improved).toBe(true)
  })

  it('rejects invalid candidates and deadlines including late zero point finishes', () => {
    const repository = new BrowserDriftBestRepository(new MemoryStore())
    for (const candidate of [
      { score: -1, elapsed: 1 },
      { score: 90_001, elapsed: 1 },
      { score: 1.5, elapsed: 1 },
      { score: 0, elapsed: 0 },
      { score: 0, elapsed: 60 },
      { score: 0, elapsed: 60.01 },
      { score: Number.NaN, elapsed: 1 },
    ]) {
      expect(() => repository.record('admin-a', target, candidate)).toThrow(/Invalid/u)
    }
  })

  it('does not write when existing data is corrupt or the checked read is unavailable', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    storage.values.set(keyFor('admin-a'), '{broken')
    expect(() => repository.record('admin-a', target, { score: 10, elapsed: 20 })).toThrow(/invalid/u)
    expect(storage.get(keyFor('admin-a'))).toBe('{broken')

    const newer = JSON.stringify({ version: 2, best: { score: 42, elapsed: 11 } })
    storage.values.set(keyFor('admin-a'), newer)
    expect(() => repository.record('admin-a', target, { score: 61, elapsed: 19 })).toThrow(/invalid/u)
    expect(storage.get(keyFor('admin-a'))).toBe(newer)

    storage.values.clear()
    storage.failRead = true
    expect(() => repository.load('admin-a', target)).toThrow(/read/u)
    expect(() => repository.record('admin-a', target, { score: 10, elapsed: 20 })).toThrow(/read/u)
    expect(storage.values.size).toBe(0)
  })

  it('fails explicitly when storage rejects an improved result and preserves prior data', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    repository.record('admin-a', target, { score: 10, elapsed: 20 })
    const saved = storage.get(keyFor('admin-a'))
    storage.failWrite = true

    expect(() => repository.record('admin-a', target, { score: 11, elapsed: 19 })).toThrow(/save/u)
    expect(storage.get(keyFor('admin-a'))).toBe(saved)
  })

  it('rejects invalid owners and target descriptors before accessing storage', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    expect(() => repository.load(' ', target)).toThrow(/owner/u)
    expect(() => repository.load('admin-a', { key: '', seconds: 60 })).toThrow(/target/u)
    expect(() => repository.load('admin-a', { key: 'valid', seconds: 301 })).toThrow(/target/u)
    expect(storage.values.size).toBe(0)
  })
})

it('compares against the latest local result and uses the raw time even when displayed milliseconds tie', () => {
  const storage = new MemoryStore()
  const first = new BrowserDriftBestRepository(storage)
  const other = new BrowserDriftBestRepository(storage)
  const old = { score: 800, elapsed: 23.1 }
  const latest = { score: 900, elapsed: 24.1239 }
  first.record('admin', target, old)
  expect(first.load('admin', target)).toEqual(old)
  expect(other.record('admin', target, latest)).toEqual({ best: latest, previous: old, improved: true })
  expect(first.record('admin', target, { score: 850, elapsed: 22 })).toEqual({ best: latest, improved: false })
  const faster = { score: latest.score, elapsed: 24.1237 }
  expect(first.record('admin', target, faster)).toEqual({ best: faster, previous: latest, improved: true })
  expect(other.load('admin', target)).toEqual(faster)
})
