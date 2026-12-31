// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { connectGamepad } from '@/ui/gamepad'
import { createGamepadMenu } from '@/ui/menu/gamepadMenu'
import { button, element } from '@/ui/dom'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

function fakeBrowser() {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0, touched: false }))
  const pad = { connected: false, mapping: 'standard', index: 1, axes: [0, 0], buttons }
  const getGamepads = vi.fn(() => [null, pad.connected ? pad : null])
  vi.stubGlobal('navigator', { getGamepads })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  let next: FrameRequestCallback | undefined
  vi.stubGlobal('requestAnimationFrame', (task: FrameRequestCallback) => { next = task; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { next = undefined })
  const sample = (...pressed: number[]) => {
    buttons.forEach((item, index) => { item.pressed = pressed.includes(index) })
    const task = next
    next = undefined
    if (!task) throw new Error('Expected a connected gamepad')
    task(16)
  }
  const connect = () => {
    pad.connected = true
    window.dispatchEvent(new Event('gamepadconnected'))
  }
  return { pad, getGamepads, connect, sample, polling: () => !!next }
}

it('polls only a connected standard pad, ignores held edges and releases on disconnect or lost focus', () => {
  const { pad, connect, sample, polling } = fakeBrowser()
  const drive = vi.fn()
  const stop = connectGamepad({ root: document.body, driving: () => true, drive, back: vi.fn() })
  cleanups.push(stop)
  expect(polling()).toBe(false)
  pad.mapping = ''
  connect()
  expect(polling()).toBe(false)
  pad.mapping = 'standard'
  connect()
  sample(9)
  expect(drive).toHaveBeenLastCalledWith(pad, undefined)
  sample()
  sample(3, 7)
  sample(3, 7)
  expect(drive.mock.calls.map(call => call[1])).toEqual([undefined, undefined, 3, 7, undefined])
  window.dispatchEvent(new Event('blur'))
  expect(polling()).toBe(false)
  expect(drive).toHaveBeenLastCalledWith(undefined, undefined)
  window.dispatchEvent(new Event('focus'))
  sample(3)
  expect(drive).toHaveBeenLastCalledWith(pad, undefined)
  pad.connected = false
  sample()
  expect(drive).toHaveBeenLastCalledWith(undefined, undefined)
  expect(polling()).toBe(false)
  stop()
  connect()
  expect(polling()).toBe(false)
})

it('keeps a held confirm press out of boost and clears driving when an overlay opens', () => {
  const { connect, sample } = fakeBrowser()
  let driving = false
  const start = button('Start', 'start', () => { driving = true })
  document.body.append(start)
  start.focus()
  const drive = vi.fn()
  cleanups.push(connectGamepad({ root: document.body, driving: () => driving, drive, back: vi.fn() }))
  connect()
  sample()
  sample(0)
  sample(0)
  expect(drive.mock.calls.map(call => call[1])).toEqual([undefined])
  driving = false
  sample(0)
  expect(drive).toHaveBeenLastCalledWith(undefined, undefined)
  expect(driving).toBe(false)
})

it('ignores a denied Gamepad API without starting a frame loop', () => {
  const { polling, getGamepads } = fakeBrowser()
  getGamepads.mockImplementation(() => { throw new DOMException('Denied', 'SecurityError') })
  cleanups.push(connectGamepad({ root: document.body, driving: () => false, drive: vi.fn(), back: vi.fn() }))
  expect(polling()).toBe(false)
})

it('keeps the pointer and D-pad inside the active dialog and skips unavailable controls', () => {
  const background = vi.fn(), select = vi.fn()
  const covered = button('Home', 'home', background)
  const dialog = element('section')
  dialog.setAttribute('role', 'dialog')
  const disabled = button('Locked', 'locked', background)
  disabled.disabled = true
  const confirm = button('OK', 'ok', select)
  const icon = element('span')
  confirm.append(icon)
  dialog.append(disabled, confirm)
  document.body.append(covered, dialog)
  const menu = createGamepadMenu(document.body, vi.fn())
  cleanups.push(menu.destroy)
  const hit = vi.fn<() => Element>().mockReturnValue(covered)
  Object.defineProperty(document, 'elementFromPoint', { value: hit, configurable: true })
  menu.sample([0.12, -0.1], undefined, 16)
  expect(document.querySelector('.gamepad-cursor')).toBeNull()
  menu.sample([0.8], 0, 16)
  expect(document.querySelector('.gamepad-cursor')).not.toBeNull()
  expect(background).not.toHaveBeenCalled()
  hit.mockReturnValue(icon)
  menu.sample([], 0, 16)
  expect(select).toHaveBeenCalledTimes(1)
  menu.sample([], 13, 16)
  expect(document.querySelector('.gamepad-cursor')).toBeNull()
  expect(document.activeElement).toBe(confirm)
  menu.sample([], 0, 16)
  expect(select).toHaveBeenCalledTimes(2)
})
