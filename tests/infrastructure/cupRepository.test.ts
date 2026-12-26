import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CUP_TRACK_IDS, cupTrackIds, createCup, createSoloFixedCup, createSoloWeeklyCup, cupPublicationKey, recordCupResult, advanceCup } from '@/application/race/circuitCup'
import { WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { BrowserCupRepository } from '@/infrastructure/storage/cupRepository'
import type { KeyValueStore } from '@/application/ports/storage'

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>()
  return {
    get: key => data.get(key) ?? null,
    set: (key, value) => { data.set(key, value); return true },
    remove: key => data.delete(key),
  }
}

describe('Cup lineup persistence', () => {
  it('remembers the most recently built lineup independently of the unfinished cup', () => {
    const repo = new BrowserCupRepository(memoryStore())
    expect(repo.load().lineup).toEqual(DEFAULT_CUP_TRACK_IDS)
    const checkpoint = createCup('blue', 'hard', ['official-harbor-grid', 'official-canyon-run'])
    expect(repo.save({ checkpoint, bestPlacement: null, lineup: ['official-playroom-clover'] })).toBe(true)
    const reloaded = repo.load()
    expect(reloaded.lineup).toEqual(['official-playroom-clover'])
    expect(cupTrackIds(requireFixture(reloaded.checkpoint))).toEqual(['official-harbor-grid', 'official-canyon-run'])
    expect(reloaded.checkpoint?.index).toBe(0)
    expect(repo.save({ checkpoint: null, bestPlacement: null, lineup: [] })).toBe(true)
    expect(repo.load().lineup).toEqual([])
  })

  it('retires the old implicit four-round checkpoint and rejects corrupt lineups', () => {
    const store = memoryStore()
    store.set('trackforge-cup-v1', JSON.stringify({
      version: 1, bestPlacement: 2,
      checkpoint: { car: 'blue', difficulty: 'normal', index: 1,
        rounds: [[{ id: 'player', label: 'You', points: 10 }]] },
    }))
    const repo = new BrowserCupRepository(store)
    const progress = repo.load()
    expect(progress.bestPlacement).toBe(2)
    expect(progress.checkpoint).toBeNull()
    expect(progress.lineup).toEqual(DEFAULT_CUP_TRACK_IDS)
    store.set('trackforge-cup-v1', JSON.stringify({
      version: 1, bestPlacement: 2,
      lineup: Array(200).fill('huge'),
      checkpoint: { car: 'blue', difficulty: 'normal', index: 20, rounds: [], trackIds: ['official-meadow'] },
    }))
    expect(repo.load()).toEqual({ checkpoint: null, bestPlacement: 2, lineup: DEFAULT_CUP_TRACK_IDS })
  })
  it('migrates retired official IDs while retaining custom Cups and their best placement', () => {
    const storage = memoryStore()
    storage.set('trackforge-cup-v1', JSON.stringify({
      version: 1, bestPlacement: 2,
      lineup: ['official-meadow', 'my-authored-track', 'official-frost'],
      checkpoint: {
        car: 'blue', difficulty: 'normal', index: 0, rounds: [],
        trackIds: ['my-authored-track'],
      },
    }))
    const repo = new BrowserCupRepository(storage)
    expect(repo.load()).toMatchObject({
      bestPlacement: 2, lineup: ['my-authored-track'],
      checkpoint: { trackIds: ['my-authored-track'] },
    })
    storage.set('trackforge-cup-v1', JSON.stringify({
      version: 1, bestPlacement: 1,
      lineup: ['official-meadow', 'official-frost', 'official-city-sprint', 'official-desert-sweep', 'official-toy-box'],
      checkpoint: null,
    }))
    expect(repo.load()).toEqual({
      bestPlacement: 1, checkpoint: null, lineup: DEFAULT_CUP_TRACK_IDS,
    })
  })

})

it('migrates an unpublished single-slot result, preserves account ownership, and isolates malformed pending entries', () => {
  const storage = memoryStore()
  let cup = createCup('blue', 'normal', DEFAULT_CUP_TRACK_IDS, '111')
  const standings = [{ id: 'player', car: 'blue' as const, player: true, place: 1, finishTime: 10, lap: 1 }]
  for (let i = 0; i < DEFAULT_CUP_TRACK_IDS.length; i++) cup = recordCupResult(i ? advanceCup(cup) : cup, standings)
  const repo = new BrowserCupRepository(storage)
  storage.set('trackforge-cup-v1', JSON.stringify({ version: 2, checkpoint: null, bestPlacement: 1, lastCompleted: cup }))
  expect(repo.load().pendingPublications).toEqual([cup])
  storage.set('trackforge-cup-v1', JSON.stringify({ version: 2, checkpoint: createCup(), bestPlacement: 1, lastCompleted: cup,
    pendingPublications: [null, cup, cup, { ...cup, publicationOwner: {} }] }))
  expect(repo.load().pendingPublications).toEqual([cup])
  expect(repo.load().checkpoint).toEqual(createCup())
  expect(repo.save({ ...repo.load(), pendingPublications: [] })).toBe(true)
  expect(repo.load().pendingPublications).toEqual([])
})

it('preserves an observed weekly revision across checkpoint reloads and rejects malformed revisions', () => {
  const repo = new BrowserCupRepository(memoryStore())
  const legacy = createSoloWeeklyCup(WEEKLY_CUP_START, '111')
  const checkpoint = { ...legacy, weeklyRevision: 'a'.repeat(64) }
  expect(repo.save({ checkpoint, bestPlacement: null })).toBe(true)
  expect(repo.load().checkpoint).toEqual(checkpoint)
  expect(cupPublicationKey(checkpoint)).not.toBe(cupPublicationKey(legacy))
  expect(repo.save({ checkpoint: { ...checkpoint, weeklyRevision: 'invalid' }, bestPlacement: null })).toBe(true)
  expect(repo.load().checkpoint).toBeNull()
  expect(repo.save({ checkpoint: legacy, bestPlacement: null })).toBe(true)
  expect(repo.load().checkpoint).toEqual(legacy)
})

it('keeps a fixed ghost Cup checkpoint separate from an existing AI Cup result', () => {
  const storage = memoryStore()
  const repo = new BrowserCupRepository(storage)
  const checkpoint = createSoloFixedCup('classic-v2', 'green', '111')
  const standings = [{ id: 'player', car: 'blue' as const, player: true, place: 1, finishTime: 10, lap: 1 }]
  let legacy = createCup('blue', 'hard', DEFAULT_CUP_TRACK_IDS, '111')
  for (let index = 0; index < DEFAULT_CUP_TRACK_IDS.length; index++) legacy = recordCupResult(index ? advanceCup(legacy) : legacy, standings)
  const progress = { checkpoint, bestPlacement: 2, pendingPublications: [legacy] }
  expect(repo.save(progress)).toBe(true)
  expect(repo.load()).toMatchObject(progress)
  expect(repo.save({ ...progress, checkpoint: { ...checkpoint, fixedBoard: 'curated-v2' } })).toBe(true)
  expect(repo.load()).toMatchObject({ ...progress, checkpoint: null })
})
