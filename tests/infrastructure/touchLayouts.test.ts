import { describe, expect, it } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import type { TouchLayout, TouchLayoutKey, TouchLayouts } from '@/application/touchLayouts'
import { BrowserPreferencesRepository } from '@/infrastructure/storage/preferencesRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { requireFixture } from '../fixtures/requireFixture'

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>()
  failSnapshot = false

  get(key: string) { return this.values.get(key) ?? null }

  set(key: string, value: string) {
    if (this.failSnapshot && key === STORAGE_KEYS.preferencesSnapshot) return false
    this.values.set(key, value)
    return true
  }

  remove(key: string) { return this.values.delete(key) }
}

function readSnapshot(store: KeyValueStore): { version: number; values: Record<string, unknown> } {
  const raw = requireFixture(store.get(STORAGE_KEYS.preferencesSnapshot))
  const snapshot: unknown = JSON.parse(raw)
  if (typeof snapshot !== 'object' || snapshot === null || !('values' in snapshot) ||
    typeof snapshot.values !== 'object' || snapshot.values === null) throw new Error('Missing snapshot values')
  return { version: 1, values: { ...snapshot.values } }
}

const layoutKeys: readonly TouchLayoutKey[] = [
  'portrait-drag-auto-left', 'portrait-drag-auto-right',
  'portrait-drag-manual-left', 'portrait-drag-manual-right',
  'portrait-buttons-auto-left', 'portrait-buttons-auto-right',
  'portrait-buttons-manual-left', 'portrait-buttons-manual-right',
  'landscape-drag-auto-left', 'landscape-drag-auto-right',
  'landscape-drag-manual-left', 'landscape-drag-manual-right',
  'landscape-buttons-auto-left', 'landscape-buttons-auto-right',
  'landscape-buttons-manual-left', 'landscape-buttons-manual-right',
]

const layoutKey = 'portrait-drag-auto-left'
const touchLayouts: TouchLayouts = { [layoutKey]: { steering: { x: .25, y: .8, size: 120 } } }

function fullLayout(index: number): TouchLayout {
  const x = (1234 + index) / 10_000
  return {
    steering: { x, y: .7654, size: 160 },
    left: { x, y: .7655, size: 159 },
    right: { x, y: .7656, size: 158 },
    brake: { x, y: .7657, size: 157 },
    throttle: { x, y: .7658, size: 156 },
    recover: { x, y: .7659, size: 155 },
  }
}

describe('device touch layouts', () => {
  it('round-trips all 16 independent variants inside the committed per-value limit', () => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    const layouts: TouchLayouts = Object.fromEntries(layoutKeys.map((key, index) => [key, fullLayout(index)]))

    expect(repo.save({ ...repo.load(), car: 'red', controlSize: 'custom', touchLayouts: layouts })).toBe(true)
    const encoded = readSnapshot(store).values[STORAGE_KEYS.touchLayouts]
    expect(typeof encoded === 'string' ? encoded.length : Infinity).toBeLessThanOrEqual(4096)
    store.set(STORAGE_KEYS.car, 'green')
    store.set(STORAGE_KEYS.touchLayouts, '{}')
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ car: 'red', controlSize: 'custom' })
    expect(repo.load().touchLayouts).toEqual(layouts)
  })

  it.each(['standard', 'large'] as const)('preserves the %s preset and its saved custom overrides', controlSize => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), controlSize, touchLayouts })).toBe(true)
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ controlSize, touchLayouts })
  })

  it('rounds coordinates and excludes invalid placements when saving device options', () => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    const layouts: TouchLayouts = {
      [layoutKey]: {
        steering: { x: .123456, y: .98765, size: 60 },
        brake: { x: 0, y: 1, size: 160 },
        recover: { x: -.01, y: .1, size: 150 },
        throttle: { x: .1, y: Infinity, size: 150 },
        left: { x: .2, y: .8, size: 160.5 },
      },
    }

    expect(repo.save({ ...repo.load(), controlSize: 'custom', touchLayouts: layouts })).toBe(true)
    expect(repo.load().touchLayouts).toEqual({ [layoutKey]: {
      steering: { x: .1235, y: .9877, size: 60 }, brake: { x: 0, y: 1, size: 160 },
    } })
  })

  it('ignores unknown variants, unknown controls, and malformed persisted placements', () => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), controlSize: 'custom' })).toBe(true)
    const snapshot = readSnapshot(store)
    snapshot.values[STORAGE_KEYS.touchLayouts] = JSON.stringify({
      invalid: { steering: [.1, .2, 120] },
      [layoutKey]: {
        steering: [.25, .8, 120], horn: [.2, .3, 100],
        brake: ['.1', .4, 160], throttle: [.5, .9, 59],
        left: [.5, .9, 161], right: [.5, .9, 90.5], recover: [.5, .9, 100, 0],
      },
      'landscape-drag-auto-right': [],
    })
    store.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))

    expect(repo.load().touchLayouts).toEqual(touchLayouts)
  })

  it.each([
    ['missing', undefined],
    ['malformed', '{invalid json'],
    ['wrong type', { [layoutKey]: { steering: [.25, .8, 120] } }],
    ['oversized', ' '.repeat(4097)],
  ])('keeps unrelated committed settings when the layout field is %s', (_reason, raw) => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), car: 'red', controlSize: 'large' })).toBe(true)
    const snapshot = readSnapshot(store)
    snapshot.values[STORAGE_KEYS.touchLayouts] = raw
    store.set(STORAGE_KEYS.preferencesSnapshot, JSON.stringify(snapshot))
    store.set(STORAGE_KEYS.car, 'green')
    store.set(STORAGE_KEYS.touchLayouts, JSON.stringify({ [layoutKey]: { steering: [.25, .8, 120] } }))

    const settings = new BrowserPreferencesRepository(store).load()
    expect(settings).toMatchObject({ car: 'red', controlSize: 'large' })
    expect(settings.touchLayouts).toBeUndefined()
  })

  it('keeps layouts and the control mode atomic when the next write fails', () => {
    const store = new MemoryStore()
    const repo = new BrowserPreferencesRepository(store)
    expect(repo.save({ ...repo.load(), controlSize: 'custom', touchLayouts })).toBe(true)
    const committed = store.get(STORAGE_KEYS.preferencesSnapshot)
    store.failSnapshot = true

    expect(repo.save({ ...repo.load(), controlSize: 'standard', touchLayouts: {} })).toBe(false)
    expect(store.get(STORAGE_KEYS.preferencesSnapshot)).toBe(committed)
    expect(store.get(STORAGE_KEYS.controlSize)).toBe('custom')
    expect(new BrowserPreferencesRepository(store).load()).toMatchObject({ controlSize: 'custom', touchLayouts })

    store.failSnapshot = false
    expect(repo.save({ ...repo.load(), touchLayouts: {} })).toBe(true)
    expect(repo.load().touchLayouts).toBeUndefined()
  })
})
