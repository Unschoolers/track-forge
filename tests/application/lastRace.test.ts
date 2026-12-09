import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { describe, expect, it } from 'vitest'
import { BrowserLastRaceRepository } from '@/infrastructure/storage/lastRaceRepository'
import { asTrackId } from '@/domain/model'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'

describe('last race storage', () => {
  it('round trips a resolved setup and rejects corrupt entries', () => {
    const data = new Map<string, string>()
    const store = new BrowserLastRaceRepository({ get: (key) => data.get(key) ?? null, set: (key, value) => { data.set(key, value); return true }, remove: (key) => data.delete(key) })
    const race = { trackId: asTrackId('saved'), course: 'v2:123', setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 2, mode: 'ghost' as const, lighting: 'night' as const } }
    expect(store.save(race)).toBe(true)
    expect(store.load()).toEqual(race)
    const longRace = { ...race, setup: { ...race.setup, laps: 10 } }
    expect(store.save(longRace)).toBe(true)
    expect(store.load()).toEqual(longRace)
    data.set(STORAGE_KEYS.lastRace, JSON.stringify({ ...race, setup: { ...race.setup, laps: 11 } }))
    expect(store.load()).toBeNull()
    data.set(STORAGE_KEYS.lastRace, '{broken')
    expect(store.load()).toBeNull()
  })

  it('round trips storm weather and rejects unknown weather ids without changing legacy records', () => {
    const data = new Map<string, string>()
    const store = new BrowserLastRaceRepository({ get: key => data.get(key) ?? null, set: (key, value) => { data.set(key, value); return true }, remove: key => data.delete(key) })
    const race = { trackId: asTrackId('storm'), course: 'v3:123', setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 2, mode: 'normal' as const, lighting: 'day' as const, weather: 'thunderstorm' as const } }
    expect(store.save(race)).toBe(true)
    expect(store.load()).toEqual(race)
    const snow = { ...race, setup: { ...race.setup, weather: 'snowstorm' as const } }
    expect(store.save(snow)).toBe(true)
    expect(store.load()).toEqual(snow)
    const saved = JSON.parse(data.get(STORAGE_KEYS.lastRace) ?? 'null') as { setup: Record<string, unknown> }
    saved.setup.weather = 'unknown'
    data.set(STORAGE_KEYS.lastRace, JSON.stringify(saved))
    expect(store.load()).toBeNull()
  })

  it('round trips the exact garage allocation and rejects incompatible modes or revisions', () => {
    const data = new Map<string, string>()
    const store = new BrowserLastRaceRepository({ get: (key) => data.get(key) ?? null, set: (key, value) => { data.set(key, value); return true }, remove: (key) => data.delete(key) })
    const playerTuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION,
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 7, braking: 3 } })
    const race = { trackId: asTrackId('tuned'), course: 'v3:123',
      setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 2,
        mode: 'normal' as const, lighting: 'night' as const, playerTuning } }
    expect(store.save(race)).toBe(true)
    expect(store.load()).toEqual(race)
    const ghost = { ...race, setup: { ...race.setup, mode: 'ghost' as const } }
    expect(store.save(ghost)).toBe(true)
    expect(store.load()).toEqual(ghost)
    expect(store.save({ ...race, setup: { ...race.setup, mode: 'boost-practice' } })).toBe(true)
    expect(store.load()).toBeNull()
  })

  it('round trips Boost Practice only with its exact frozen rules', () => {
    const data = new Map<string, string>()
    const store = new BrowserLastRaceRepository({ get: (key) => data.get(key) ?? null, set: (key, value) => { data.set(key, value); return true }, remove: (key) => data.delete(key) })
    const race = {
      trackId: asTrackId('boost-practice'), course: 'v3:123',
      setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 2, mode: 'boost-practice' as const,
        lighting: 'night' as const, driftBoostRules: DRIFT_BOOST_V1_RULES },
    }
    expect(store.save(race)).toBe(true)
    expect(store.load()).toEqual(race)
    const saved = JSON.parse(data.get(STORAGE_KEYS.lastRace) ?? 'null') as { setup: Record<string, unknown> }
    saved.setup.driftBoostRules = { ...DRIFT_BOOST_V1_RULES, revision: 'drift-boost-v1', secondsToFull: 5 }
    data.set(STORAGE_KEYS.lastRace, JSON.stringify(saved))
    expect(store.load()).toEqual(race)
    saved.setup.driftBoostRules = { ...DRIFT_BOOST_V1_RULES, secondsToFull: 4 }
    data.set(STORAGE_KEYS.lastRace, JSON.stringify(saved))
    expect(store.load()).toBeNull()
  })
})

it('persists only valid account-bound ghost message references', () => {
  const data = new Map<string, string>()
  const store = new BrowserLastRaceRepository({ get: key => data.get(key) ?? null, set: (key, value) => { data.set(key, value); return true }, remove: key => data.delete(key) })
  const race = { trackId: asTrackId('canonical'), course: 'v3:123',
    setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 1, mode: 'ghost' as const, lighting: 'day' as const },
    challenge: { owner: 'player', id: '1796688000000:' + 'a'.repeat(64) } }
  expect(store.save(race)).toBe(true)
  expect(store.load()).toEqual(race)
  expect(store.save({ ...race, challenge: { ...race.challenge, id: 'invalid' } })).toBe(true)
  expect(store.load()).toBeNull()
  expect(store.save({ ...race, setup: { ...race.setup, mode: 'normal' } })).toBe(true)
  expect(store.load()).toBeNull()
})
