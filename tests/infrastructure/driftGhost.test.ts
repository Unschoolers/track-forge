import { describe, expect, it } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import type { DriftGhostRun } from '@/application/race/driftGhost'
import { BrowserDriftBestRepository } from '@/infrastructure/storage/driftBestRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { requireFixture } from '../fixtures/requireFixture'

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>()
  failRead = false
  failWrite = false

  get(key: string): string | null { return this.values.get(key) ?? null }
  getChecked(key: string) { return this.failRead ? { ok: false as const } : { ok: true as const, value: this.get(key) } }
  set(key: string, value: string): boolean {
    if (this.failWrite) return false
    this.values.set(key, value)
    return true
  }
  remove(key: string): boolean { return this.values.delete(key) }
}

const run: DriftGhostRun = {
  car: 'blue', time: 10, score: 200,
  frames: [
    { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: 10, x: 20, y: 0, z: 0, angle: 1, structureRunId: 'bridge' },
  ],
  scores: [[0, 0], [5, 200]],
}
const keyFor = (owner: string, course: string, car: string) =>
  `${STORAGE_KEYS.adminDriftBests}:${encodeURIComponent(owner)}:solo-ghost:${encodeURIComponent(course)}:${car}`

describe('BrowserDriftBestRepository Solo Drift ghosts', () => {
  it('stores a validated ghost per owner, course and car', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    repository.recordGhost('owner-a', 'course-1', run)

    expect(repository.loadGhost('owner-a', 'course-1', 'blue')).toEqual(run)
    expect(repository.loadGhost('owner-b', 'course-1', 'blue')).toBeNull()
    expect(repository.loadGhost('owner-a', 'course-2', 'blue')).toBeNull()
    expect(repository.loadGhost('owner-a', 'course-1', 'red')).toBeNull()
    expect(JSON.parse(storage.get(keyFor('owner-a', 'course-1', 'blue')) ?? '')).toEqual({ version: 1, run })
  })

  it('retains only higher scores and the faster replay for score ties', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    repository.recordGhost('owner-a', 'course-1', run)
    const stored = storage.get(keyFor('owner-a', 'course-1', 'blue'))
    repository.recordGhost('owner-a', 'course-1', { ...run, score: 199, scores: [[0, 0], [5, 199]] })
    repository.recordGhost('owner-a', 'course-1', { ...run, time: 10 })
    expect(storage.get(keyFor('owner-a', 'course-1', 'blue'))).toBe(stored)
    const faster = { ...run, time: 9.5, frames: [requireFixture(run.frames[0]), { ...requireFixture(run.frames[1]), t: 9.5 }] }
    repository.recordGhost('owner-a', 'course-1', faster)
    expect(repository.loadGhost('owner-a', 'course-1', 'blue')).toEqual(faster)
  })

  it('rejects malformed candidates, corrupt durable values and unavailable reads', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    const invalidRuns: DriftGhostRun[] = [
      { ...run, score: -1 }, { ...run, score: 1.5 }, { ...run, time: 0 },
      { ...run, frames: [] }, { ...run, scores: [[0, 1]] }, { ...run, scores: [[0, 0], [11, 200]] },
    ]
    for (const candidate of invalidRuns) {
      expect(() => repository.recordGhost('owner-a', 'course-1', candidate)).toThrow(/Invalid/u)
    }
    const key = keyFor('owner-a', 'course-1', 'blue')
    storage.values.set(key, '{broken')
    expect(() => repository.loadGhost('owner-a', 'course-1', 'blue')).toThrow(/invalid/u)
    expect(() => repository.recordGhost('owner-a', 'course-1', run)).toThrow(/invalid/u)
    storage.values.clear()
    storage.failRead = true
    expect(() => repository.loadGhost('owner-a', 'course-1', 'blue')).toThrow(/read/u)
    expect(() => repository.recordGhost('owner-a', 'course-1', run)).toThrow(/read/u)
    expect(storage.values.size).toBe(0)
  })

  it('validates owner and course keys and leaves prior data after failed writes', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftBestRepository(storage)
    expect(() => repository.loadGhost(' ', 'course-1', 'blue')).toThrow(/ghost/u)
    expect(() => repository.loadGhost('owner-a', '', 'blue')).toThrow(/ghost/u)
    repository.recordGhost('owner-a', 'course-1', run)
    const key = keyFor('owner-a', 'course-1', 'blue')
    const previous = storage.get(key)
    storage.failWrite = true
    expect(() => repository.recordGhost('owner-a', 'course-1', { ...run, score: 201, scores: [[0, 0], [5, 201]] })).toThrow(/save/u)
    expect(storage.get(key)).toBe(previous)
  })
})
