import { describe, expect, it, vi } from 'vitest'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { asTrackId } from '@/domain/model'
import type { ScoreEntry } from '@/application/ports/storage'
import { collectTrackScores } from '@/application/race/trackScoreCollection'
import { createStarterTrack } from '@/domain/track/starterTrack'

const track = asTrackId('many-results')
const category = { course: 'v2:many', laps: 2, mode: 'normal' as const }
const entry = (time: number, laps = 2): ScoreEntry => ({
  time, car: 'blue', difficulty: 'normal', recordedAt: time,
  category: { ...category, laps },
})

describe('score repository bounded top-five retention', () => {
  it('reads one fresh score bank per library snapshot including official overrides and reserved IDs', () => {
    const local = createStarterTrack(track, 1)
    const official = { ...local, routeKind: 'point-to-point' as const }
    const tracks = Array.from({ length: 100 }, (_, i) => ({ ...local, id: asTrackId(`custom-${i}`) }))
    const special = { ...local, id: asTrackId('__proto__') }
    const stageEntry = { ...entry(17), category: { ...category, routeKind: 'point-to-point' } }
    let source = JSON.stringify({ version: 3, records: {
      [track]: [entry(4), stageEntry],
      [special.id]: [entry(12), entry(0), entry(18), entry(14), entry(11), entry(17), entry(15)],
    } })
    const get = vi.fn((key: string) => key === STORAGE_KEYS.scores ? source : null)
    const repo = new BrowserScoreRepository({ get, set: () => false, remove: () => false })
    expect(collectTrackScores([], [], repo)).toEqual({})
    expect(get).not.toHaveBeenCalled()

    const result = collectTrackScores([...tracks, local, special, local], [official], repo)
    expect(result[track]).toEqual([stageEntry])
    expect(result[special.id]?.map(score => score.time)).toEqual([11, 12, 14, 15, 17])
    expect(result['custom-99']).toEqual([])
    expect(get).toHaveBeenCalledOnce()

    source = JSON.stringify({ version: 3, records: { [track]: [entry(7)] } })
    expect(collectTrackScores([local, special], [], repo)[track]).toEqual([entry(7)])
    expect(get).toHaveBeenCalledTimes(2)
    expect(result[track]).toEqual([stageEntry])
  })

  it('does not mix partial reads into a snapshot and retries the bank on the next refresh', () => {
    const local = createStarterTrack(track, 1)
    const other = { ...local, id: asTrackId('other') }
    const value = JSON.stringify({ version: 3, records: { [track]: [entry(15)], [other.id]: [entry(9)] } })
    let reads = 0
    const repo = new BrowserScoreRepository({
      get: () => null,
      getChecked: () => ++reads === 1 ? { ok: false } : { ok: true, value },
      set: () => false, remove: () => false,
    })
    expect(collectTrackScores([local, other], [], repo)).toEqual({ [track]: [], [other.id]: [] })
    expect(collectTrackScores([local, other], [], repo)).toEqual({ [track]: [entry(15)], [other.id]: [entry(9)] })
    expect(reads).toBe(2)
  })

  it('keeps only the five best results per category and maintains ties in source order', () => {
    const values = new Map<string, string>([
      [STORAGE_KEYS.scores, JSON.stringify({ [track]: [
        ...Array.from({ length: 500 }, (_, i) => entry(500 - i)),
        ...Array.from({ length: 9 }, (_, i) => entry(20 - i, 3)),
      ] })],
    ])
    const repo = new BrowserScoreRepository({
      get: key => values.get(key) ?? null,
      set: (key, value) => { values.set(key, value); return true },
      remove: key => values.delete(key),
    })
    const scores = repo.forTrack(track)
    expect(scores.filter(s => s.category?.laps === 2).map(s => s.time))
      .toEqual([1, 2, 3, 4, 5])
    expect(scores.filter(s => s.category?.laps === 3).map(s => s.time))
      .toEqual([12, 13, 14, 15, 16])
  })

  it('performs one score-storage read when recording a new result', () => {
    const values = new Map<string, string>([
      [STORAGE_KEYS.scores, JSON.stringify({ [track]: [entry(18)] })],
    ])
    const get = vi.fn((key: string) => values.get(key) ?? null)
    const repo = new BrowserScoreRepository({
      get,
      set: (key, value) => { values.set(key, value); return true },
      remove: key => values.delete(key),
    })
    expect(repo.record(track, entry(12))).toBe(true)
    expect(get.mock.calls.filter(([key]) => key === STORAGE_KEYS.scores)).toHaveLength(1)
    expect(repo.forTrack(track).map(s => s.time)).toEqual([12, 18])
  })
  it('does not write or advance the revision when cloud scores are already retained', () => {
    const values = new Map<string, string>()
    const set = vi.fn((key: string, value: string) => { values.set(key, value); return true })
    const repo = new BrowserScoreRepository({
      get: key => values.get(key) ?? null,
      set,
      remove: key => values.delete(key),
    })
    expect(repo.mergeCloudScores(track, [entry(12), entry(18)])).toBe(true)
    const revision = repo.syncRevision()
    set.mockClear()
    expect(repo.mergeCloudScores(track, [entry(12), entry(18)])).toBe(true)
    expect(repo.syncRevision()).toBe(revision)
    expect(set).not.toHaveBeenCalled()
    expect(repo.mergeCloudScores(track, [entry(9)])).toBe(true)
    expect(repo.syncRevision()).toBe(revision + 1)
    expect(set).toHaveBeenCalledOnce()
    expect(repo.forTrack(track).map(score => score.time)).toEqual([9, 12, 18])
  })

})
