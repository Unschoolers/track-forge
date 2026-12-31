import type { KeyValueStore } from '@/application/ports/storage'

export const DRIVE_ACTIONS = ['left', 'right', 'throttle', 'brake', 'recover', 'boost', 'pause'] as const

export type DriveAction = typeof DRIVE_ACTIONS[number]
export type DriverBindings = {
  readonly keyboard: Readonly<Record<DriveAction, readonly string[]>>
  readonly gamepad: Readonly<Record<DriveAction, number>>
}

type DriverBindingsStorage = Pick<KeyValueStore, 'get' | 'set'>

export const STANDARD_BUTTON_COUNT = 16
const DRIVER_BINDINGS_KEY = 'trackforge-driver-bindings-v1'
export const DEFAULT_BINDINGS: DriverBindings = {
  keyboard: {
    left: ['a', 'arrowleft'], right: ['d', 'arrowright'], throttle: ['w', 'arrowup'],
    brake: [' ', 's', 'arrowdown'], recover: ['r'], boost: ['shift'], pause: ['escape'],
  },
  gamepad: { left: 14, right: 15, throttle: 7, brake: 6, recover: 3, boost: 0, pause: 9 },
}

function safeKey(key: string, action: DriveAction): boolean {
  if (key === 'escape') return action === 'pause'
  return /^[^\p{C}]$/u.test(key) || ['shift', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validKeys(value: unknown, action: DriveAction, used: Set<string>): boolean {
  if (!Array.isArray(value) || value.length !== DEFAULT_BINDINGS.keyboard[action].length) return false
  for (const key of value) {
    if (typeof key !== 'string' || !safeKey(key, action) || key !== key.toLowerCase() || used.has(key)) return false
    used.add(key)
  }
  return true
}

function validButton(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < STANDARD_BUTTON_COUNT
}

function validBindings(value: unknown): value is DriverBindings {
  if (!record(value) || !record(value.keyboard) || !record(value.gamepad)) return false
  if (Object.keys(value.keyboard).length !== DRIVE_ACTIONS.length || Object.keys(value.gamepad).length !== DRIVE_ACTIONS.length) return false
  const keys = new Set<string>()
  const buttons = new Set<number>()
  for (const action of DRIVE_ACTIONS) {
    const button = value.gamepad[action]
    if (!validButton(button) || buttons.has(button) || !validKeys(value.keyboard[action], action, keys)) return false
    buttons.add(button)
  }
  return true
}

export function keyboardAction(bindings: DriverBindings, key: string): DriveAction | undefined {
  const normalized = key.toLowerCase()
  return DRIVE_ACTIONS.find(action => bindings.keyboard[action].includes(normalized))
}

export function bindKey(bindings: DriverBindings, action: DriveAction, slot: number, key: string): DriverBindings | undefined {
  const normalized = key.toLowerCase()
  const previous = bindings.keyboard[action][slot]
  if (previous === undefined || !safeKey(normalized, action)) return undefined
  const keyboard = { ...bindings.keyboard }
  const conflict = keyboardAction(bindings, normalized)
  if (conflict) {
    if (!safeKey(previous, conflict)) return undefined
    keyboard[conflict] = keyboard[conflict].with(keyboard[conflict].indexOf(normalized), previous)
  }
  keyboard[action] = keyboard[action].with(slot, normalized)
  return { ...bindings, keyboard }
}

export function bindButton(bindings: DriverBindings, action: DriveAction, button: number): DriverBindings | undefined {
  if (!validButton(button)) return undefined
  const previous = bindings.gamepad[action]
  const gamepad = { ...bindings.gamepad }
  const conflict = DRIVE_ACTIONS.find(candidate => candidate !== action && gamepad[candidate] === button)
  if (conflict) gamepad[conflict] = previous
  gamepad[action] = button
  return { ...bindings, gamepad }
}

export function readBindings(storage: DriverBindingsStorage): DriverBindings {
  const raw = storage.get(DRIVER_BINDINGS_KEY)
  if (raw === null) return DEFAULT_BINDINGS
  try {
    const value: unknown = JSON.parse(raw)
    return validBindings(value) ? value : DEFAULT_BINDINGS
  } catch {
    return DEFAULT_BINDINGS
  }
}

export function saveBindings(storage: DriverBindingsStorage, bindings: DriverBindings): boolean {
  if (!validBindings(bindings)) return false
  return storage.set(DRIVER_BINDINGS_KEY, JSON.stringify(bindings))
}
