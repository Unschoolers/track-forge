import { createPlayerTuning } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { describe, expect, it } from 'vitest'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { asTrackId } from '@/domain/model'

describe('score time validity', () => {
  it('persists v3 and v4 builds in the same ranked category as stock', () => {
    const values = new Map<string, string>()
    const storage = { get: (key: string) => values.get(key) ?? null,
      set: (key: string, value: string) => { values.set(key, value); return true },
      remove: (key: string) => values.delete(key) }
    const repository = new BrowserScoreRepository(storage)
    const track = asTrackId('tuned-rank')
    const playerTuning = createPlayerTuning({ revision: 'garage-v4',
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 10, acceleration: 1, braking: 4 } })
    const score = { car: 'blue' as const, difficulty: 'normal' as const, recordedAt: 100,
      category: { course: 'test', laps: 1, mode: 'normal' as const } }
    for (const time of [10, 11, 12, 13, 14]) expect(repository.record(track, { ...score, time })).toBe(true)
    const legacyTuning = createPlayerTuning({ ...playerTuning, revision: 'garage-v3' })
    expect(repository.record(track, { ...score, time: 9.5, playerTuning: legacyTuning })).toBe(true)
    expect(repository.record(track, { ...score, time: 9, playerTuning })).toBe(true)
    const loaded = new BrowserScoreRepository(storage).forTrack(track)
    expect(loaded.map(entry => entry.time)).toEqual([9, 9.5, 10, 11, 12])
    expect(loaded[0]?.playerTuning).toEqual(playerTuning)
    expect(loaded[1]?.playerTuning).toEqual(legacyTuning)
    expect(loaded[2]?.playerTuning).toBeUndefined()
    expect(repository.record(track, { ...score, time: 1,
      playerTuning: { ...playerTuning, allocation: { ...playerTuning.allocation, speed: 11 } } })).toBe(false)
  })
  it('never records zero or negative race times as leaderboard records', () => {
    const values = new Map<string, string>()
    const repository = new BrowserScoreRepository({
      get: key => values.get(key) ?? null,
      set: (key, value) => { values.set(key, value); return true },
      remove: key => values.delete(key),
    })
    const track = asTrackId('valid-time')
    const score = { car: 'blue' as const, difficulty: 'normal' as const, recordedAt: 100 }
    expect(repository.record(track, { ...score, time: 0 })).toBe(false)
    expect(repository.record(track, { ...score, time: -5 })).toBe(false)
    expect(repository.record(track, { ...score, time: 12.5 })).toBe(true)
    expect(repository.forTrack(track).map(entry => entry.time)).toEqual([12.5])
  })
})
