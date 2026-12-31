import { describe, expect, it } from 'vitest'
import {
  bindButton, bindKey, DEFAULT_BINDINGS, DRIVE_ACTIONS, keyboardAction, readBindings, saveBindings,
} from '@/application/controls/driverBindings'

class MemoryStorage {
  readonly values = new Map<string, string>()
  get(key: string) { return this.values.get(key) ?? null }
  set(key: string, value: string) { this.values.set(key, value); return true }
}

describe('driver bindings', () => {
  it('provides the current keyboard aliases and gamepad defaults', () => {
    expect(DRIVE_ACTIONS).toEqual(['left', 'right', 'throttle', 'brake', 'recover', 'boost', 'pause'])
    expect(DEFAULT_BINDINGS.keyboard).toEqual({
      left: ['a', 'arrowleft'], right: ['d', 'arrowright'], throttle: ['w', 'arrowup'],
      brake: [' ', 's', 'arrowdown'], recover: ['r'], boost: ['shift'], pause: ['escape'],
    })
    expect(DEFAULT_BINDINGS.gamepad).toEqual({ left: 14, right: 15, throttle: 7, brake: 6, recover: 3, boost: 0, pause: 9 })
  })

  it('looks up keyboard aliases case insensitively', () => {
    expect(keyboardAction(DEFAULT_BINDINGS, 'ArrowLeft')).toBe('left')
    expect(keyboardAction(DEFAULT_BINDINGS, 'S')).toBe('brake')
    expect(keyboardAction(DEFAULT_BINDINGS, 'x')).toBeUndefined()
  })

  it('swaps a keyboard conflict and preserves aliases', () => {
    const next = bindKey(DEFAULT_BINDINGS, 'right', 0, 'A')
    expect(next?.keyboard.right).toEqual(['a', 'arrowright'])
    expect(next?.keyboard.left).toEqual(['d', 'arrowleft'])
    expect(bindKey(DEFAULT_BINDINGS, 'throttle', 0, 'ArrowLeft')?.keyboard.left).toEqual(['a', 'w'])
  })

  it('validates slots and rejects unsafe or misplaced escape keys', () => {
    expect(bindKey(DEFAULT_BINDINGS, 'left', 3, 'x')).toBeUndefined()
    expect(bindKey(DEFAULT_BINDINGS, 'left', 0, 'Tab')).toBeUndefined()
    expect(bindKey(DEFAULT_BINDINGS, 'left', 0, 'Enter')).toBeUndefined()
    expect(bindKey(DEFAULT_BINDINGS, 'left', 0, 'Escape')).toBeUndefined()
    expect(bindKey(DEFAULT_BINDINGS, 'pause', 0, 'p')?.keyboard.pause).toEqual(['p'])
    expect(bindKey(DEFAULT_BINDINGS, 'boost', 0, 'Escape')).toBeUndefined()
    expect(bindKey(DEFAULT_BINDINGS, 'left', 0, 'é')?.keyboard.left[0]).toBe('é')
    expect(bindKey(DEFAULT_BINDINGS, 'left', 0, '?')?.keyboard.left[0]).toBe('?')
  })

  it('swaps gamepad conflicts and rejects buttons outside the supported range', () => {
    const next = bindButton(DEFAULT_BINDINGS, 'left', 7)
    expect(next?.gamepad.left).toBe(7)
    expect(next?.gamepad.throttle).toBe(14)
    expect(bindButton(DEFAULT_BINDINGS, 'left', 16)).toBeUndefined()
    expect(bindButton(DEFAULT_BINDINGS, 'left', 1.5)).toBeUndefined()
  })

  it('saves and reads only valid device bindings from its own key', () => {
    const storage = new MemoryStorage()
    const next = bindKey(DEFAULT_BINDINGS, 'pause', 0, 'p')
    if (!next) throw new Error('Expected pause binding to be valid.')
    expect(saveBindings(storage, next)).toBe(true)
    expect([...storage.values.keys()]).toEqual(['trackforge-driver-bindings-v1'])
    expect(readBindings(storage)).toEqual(next)
  })

  it.each(['{', 'null', '[]', JSON.stringify({ keyboard: {}, gamepad: {} }),
    JSON.stringify({ ...DEFAULT_BINDINGS, keyboard: { ...DEFAULT_BINDINGS.keyboard, pause: ['Enter'] } }),
    JSON.stringify({ ...DEFAULT_BINDINGS, keyboard: { ...DEFAULT_BINDINGS.keyboard, left: ['x'] } })])(
    'returns defaults for malformed saved bindings: %s', raw => {
      const storage = new MemoryStorage()
      storage.values.set('trackforge-driver-bindings-v1', raw)
      expect(readBindings(storage)).toEqual(DEFAULT_BINDINGS)
    },
  )
})
