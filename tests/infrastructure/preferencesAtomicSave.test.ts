import { requireFixture } from '../fixtures/requireFixture'
import { DEFAULT_PLAYER_BUILDS, LEGACY_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { describe, expect, it } from 'vitest'
import { BrowserPreferencesRepository } from '@/infrastructure/storage/preferencesRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { FRAME_RATE_LIMITS, type KeyValueStore } from '@/application/ports/storage'

class FailingStore implements KeyValueStore {
  readonly values = new Map<string, string>()
  readonly failed = new Set<string>()
  get(key: string) { return this.values.get(key) ?? null }
  set(key: string, value: string) {
    if (this.failed.has(key)) return false
    this.values.set(key, value)
    return true
  }
  remove(key: string) { return this.values.delete(key) }
}

describe('durable preferences snapshot', () => {
  it('keeps avatar binding in the snapshot and accepts snapshots from before binding', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), profileAvatarId: null, profileAvatarPendingOwner: 'account-one' })).toBe(true)
    expect(repo.load()).toMatchObject({ profileAvatarId: null, profileAvatarPendingOwner: 'account-one' })
    const snapshot = JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.profileAvatarPendingOwner]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'green')
    expect(repo.load().profileAvatarId).toBeNull()
    expect(repo.load().profileAvatarPendingOwner).toBeUndefined()
  })
  it('keeps shared Home avatar placement in the atomic snapshot and defaults older snapshots', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red' })).toBe(true)
    const snapshot = JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.avatarPlacements]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'green')
    const initial = repo.load()
    expect(initial.car).toBe('red')
    expect(initial.avatarPlacements?.home.scale).toBe(.7)
    const avatarPlacements = { home: { x: .2, y: .4, scale: .5, hidden: true }, start: { x: .8, y: .9, scale: .9, hidden: false } }
    expect(repo.save({ ...initial, avatarPlacements })).toBe(true)
    const shared = { home: avatarPlacements.home, start: avatarPlacements.home }
    expect(new BrowserPreferencesRepository(store).load().avatarPlacements).toEqual(shared)
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save(initial)).toBe(false)
    expect(repo.load().avatarPlacements).toEqual(shared)
  })
  it('persists the selected neon color and accepts older snapshots', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    const original = repo.load()
    expect(repo.save({ ...original, neonColor: 'violet' })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().neonColor).toBe('violet')
    expect(repo.save(original)).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().neonColor).toBeUndefined()
  })

  it('keeps the last complete snapshot when the next save cannot commit', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red' })).toBe(true)
    const first = store.values.get(STORAGE_KEYS.preferencesSnapshot)
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save({ ...repo.load(), car: 'yellow', raceLaps: 3 })).toBe(false)
    expect(store.values.get(STORAGE_KEYS.preferencesSnapshot)).toBe(first)
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ car: 'red', raceLaps: 2 })
  })

  it('loads the durable snapshot even when a legacy mirror write is denied', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'blue' })).toBe(true)
    store.failed.add(STORAGE_KEYS.car)
    expect(repo.save({ ...repo.load(), car: 'green', raceLaps: 1 })).toBe(true)
    expect(store.values.get(STORAGE_KEYS.car)).toBe('blue')
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ car: 'green', raceLaps: 1 })
  })

  it('preserves legacy committed settings and defaults quality, then persists new choices', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red', graphicsQuality: 'high' })).toBe(true)
    expect(repo.load().graphicsQuality).toBe('high')
    const raw = store.get(STORAGE_KEYS.preferencesSnapshot)
    if (!raw) throw new Error('Missing committed preferences')
    const snapshot = JSON.parse(raw) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.graphicsQuality]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'green')
    expect(repo.load()).toMatchObject({ car: 'red', graphicsQuality: 'medium' })
    expect(repo.save({ ...repo.load(), graphicsQuality: 'low' })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().graphicsQuality).toBe('low')
  })

  it.each(FRAME_RATE_LIMITS)('atomically persists the %i FPS limit independently of graphics quality', frameRateLimit => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.load().frameRateLimit).toBe(120)
    expect(repo.save({ ...repo.load(), graphicsQuality: 'high', frameRateLimit })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ graphicsQuality: 'high', frameRateLimit })
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save({ ...repo.load(), frameRateLimit: frameRateLimit === 30 ? 60 : 30 })).toBe(false)
    expect(new BrowserPreferencesRepository(store).load().frameRateLimit).toBe(frameRateLimit)
  })

  it('defaults older committed snapshots and invalid frame limits without falling back to mirrors', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red', frameRateLimit: 30 })).toBe(true)
    const snapshot = JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.frameRateLimit]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'green')
    expect(repo.load()).toMatchObject({ car: 'red', frameRateLimit: 120 })
    snapshot.values[STORAGE_KEYS.frameRateLimit] = '45'
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    expect(repo.load()).toMatchObject({ car: 'red', frameRateLimit: 120 })
  })

  it('defaults show FPS off in older snapshots and persists the selected value', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red', showFps: true })).toBe(true)
    const raw = store.get(STORAGE_KEYS.preferencesSnapshot)
    if (!raw) throw new Error('Missing committed preferences')
    const snapshot = JSON.parse(raw) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.showFps]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.showFps, '1')
    expect(repo.load()).toMatchObject({ car: 'red', showFps: false })
    expect(repo.save({ ...repo.load(), showFps: true })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().showFps).toBe(true)
  })

  it('defaults ghost visibility on for older snapshots and restores the saved choice', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.load().showGhost).toBe(true)
    expect(repo.save({ ...repo.load(), car: 'red', showGhost: false })).toBe(true)
    const snapshot = JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.showGhost]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'blue')
    expect(repo.load()).toMatchObject({ car: 'red', showGhost: true })
    store.failed.add(STORAGE_KEYS.showGhost)
    expect(repo.save({ ...repo.load(), showGhost: false })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().showGhost).toBe(false)
  })

  it('loads old committed preferences and atomically persists independent garage builds', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red' })).toBe(true)
    const raw = store.get(STORAGE_KEYS.preferencesSnapshot)
    if (!raw) throw new Error('Missing snapshot')
    const old = JSON.parse(raw) as { values: Record<string, string> }
    delete old.values[STORAGE_KEYS.playerBuilds]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(old))
    store.values.set(STORAGE_KEYS.car, 'yellow')
    expect(repo.load().car).toBe('red')
    expect(repo.load().playerBuilds).toBeUndefined()
    const builds = { ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 8, braking: 2 } }
    expect(repo.save({ ...repo.load(), playerBuilds: builds })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().playerBuilds).toEqual(builds)
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save({ ...repo.load(), playerBuilds: DEFAULT_PLAYER_BUILDS })).toBe(false)
    expect(new BrowserPreferencesRepository(store).load().playerBuilds).toEqual(builds)
  })

  it('persists optional Drift builds independently and recovers old or malformed snapshots', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red' })).toBe(true)
    const raw = store.get(STORAGE_KEYS.preferencesSnapshot)
    if (!raw) throw new Error('Missing snapshot')
    const old = JSON.parse(raw) as { values: Record<string, string> }
    delete old.values[STORAGE_KEYS.driftBuilds]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(old))
    store.values.set(STORAGE_KEYS.car, 'yellow')
    expect(repo.load()).toMatchObject({ car: 'red' })
    expect(repo.load().driftBuilds).toBeUndefined()

    const preferences = { ...repo.load(), driftBuilds: DEFAULT_DRIFT_BUILDS }
    expect(repo.save(preferences)).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().driftBuilds).toEqual(DEFAULT_DRIFT_BUILDS)
    expect(store.get(STORAGE_KEYS.driftBuilds)).toContain('steering')

    const saved = JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }
    saved.values[STORAGE_KEYS.driftBuilds] = 'x'.repeat(4097)
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(saved))
    store.values.set(STORAGE_KEYS.car, 'blue')
    expect(repo.load().car).toBe('red')
    expect(repo.load().driftBuilds).toBeUndefined()
    saved.values[STORAGE_KEYS.driftBuilds] = '{invalid'
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(saved))
    expect(new BrowserPreferencesRepository(store).load().driftBuilds).toBeUndefined()
    expect(repo.save(repo.load())).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().driftBuilds).toBeUndefined()
    expect(STORAGE_KEYS.driftBuilds in (JSON.parse(requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))) as { values: Record<string, string> }).values).toBe(false)
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save({ ...preferences, driftBuilds: DEFAULT_DRIFT_BUILDS })).toBe(false)
    expect(new BrowserPreferencesRepository(store).load().driftBuilds).toBeUndefined()
  })

  it('migrates legacy garage preferences to the 25-point cap and saves the result', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    store.values.set(STORAGE_KEYS.playerBuilds, JSON.stringify({
      ...LEGACY_PLAYER_BUILDS, red: { ...LEGACY_PLAYER_BUILDS.red, speed: 10, braking: 6 },
    }))
    const migrated = repo.load()
    expect(migrated.playerBuilds).toEqual({
      ...DEFAULT_PLAYER_BUILDS, red: { speed: 6, acceleration: 7, handling: 4, braking: 6, offroad: 2 },
    })
    expect(repo.save(migrated)).toBe(true)
    expect(new BrowserPreferencesRepository(store).load().playerBuilds).toEqual(migrated.playerBuilds)
  })

  it('defaults legacy snapshots to the regular camera and persists comfort independently of dynamic zoom', () => {
    const store = new FailingStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red', dynamicZoomEnabled: false })).toBe(true)
    const raw = store.get(STORAGE_KEYS.preferencesSnapshot)
    if (!raw) throw new Error('Missing committed preferences')
    const snapshot = JSON.parse(raw) as { values: Record<string, string> }
    delete snapshot.values[STORAGE_KEYS.comfortCamera]
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.values.set(STORAGE_KEYS.car, 'green')
    store.values.set(STORAGE_KEYS.comfortCamera, '1')
    expect(repo.load()).toMatchObject({ car: 'red', dynamicZoomEnabled: false, comfortCameraEnabled: false })
    expect(repo.save({ ...repo.load(), comfortCameraEnabled: true })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({
      car: 'red', dynamicZoomEnabled: false, comfortCameraEnabled: true,
    })
    store.failed.add(STORAGE_KEYS.preferencesSnapshot)
    expect(repo.save({ ...repo.load(), comfortCameraEnabled: false })).toBe(false)
    expect(new BrowserPreferencesRepository(store).load().comfortCameraEnabled).toBe(true)
  })

  it('recovers safely from malformed snapshot while retaining legacy preference decoding', () => {
    const store = new FailingStore()
    store.values.set(STORAGE_KEYS.car, 'yellow')
    store.values.set(STORAGE_KEYS.preferencesSnapshot, '{invalid')
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.load().car).toBe('yellow')
    store.values.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify({ version: 1, values: { [STORAGE_KEYS.car]: 42 } }))
    expect(repo.load().car).toBe('yellow')
  })
})
