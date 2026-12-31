// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_BINDINGS, type DriverBindings } from '@/application/controls/driverBindings'
import { RaceInputController } from '@/phaser/input/raceInput'
import { DialogController } from '@/ui/dialogController'
import { createGamepadMenu } from '@/ui/menu/gamepadMenu'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { menuState, noop } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
  document.body.replaceChildren()
})

function controls(saveOk = true) {
  const base = menuState()
  let current = DEFAULT_BINDINGS
  const read = () => current
  const save = vi.fn((value: DriverBindings) => {
    if (saveOk) current = value
    return saveOk
  })
  const close = vi.fn()
  const overlay = { type: 'options', returnTo: 'home' } as const
  const root = createOptionsModal({ ...base, overlay }, {
    close, editPlayerName: noop, previewVolume: noop, setVolume: noop, preferences: noop, bindings: { read, save },
  })
  document.body.append(root)
  const dialogs = new DialogController()
  dialogs.afterRender(root, overlay, close)
  const menu = createGamepadMenu(root, close)
  cleanup.push(() => dialogs.destroy(), menu.destroy)
  const action = (id: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
  action('options-tab-controls').click()
  const press = (index: number) => menu.sample([], index, 16)
  return { root, action, press, close, save, read, input: new RaceInputController(read) }
}

function sendKey(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  document.activeElement?.dispatchEvent(event)
  return event
}

it('keeps touch controls in order and swaps keyboard assignments only on Save', () => {
  const { root, action, input, save } = controls()
  expect([...root.querySelectorAll('.touch-setting h4')].map(node => node.textContent)).toEqual([
    'Steering layout', 'Steering sensitivity', 'Steering hand', 'Control size',
  ])
  action('map-keyboard').click()
  action('bind-left-0').click()
  expect(sendKey('D').defaultPrevented).toBe(true)
  expect(action('bind-right-0').textContent).toBe('A')
  expect(save).not.toHaveBeenCalled()
  action('save-bindings').click()
  expect(document.activeElement).toBe(action('map-keyboard'))
  input.setKeyboard('d', true)
  expect(input.snapshot().steering).toBe(-1)
  action('map-keyboard').click()
  action('reset-bindings').click()
  action('save-bindings').click()
  expect(save).toHaveBeenLastCalledWith(DEFAULT_BINDINGS)
})

it('keeps Back, Cancel and reserved keys inside the appropriate layer', () => {
  const { action, close, save, press } = controls()
  action('map-keyboard').click()
  action('bind-brake-0').click()
  sendKey('Enter')
  expect(action('bind-brake-0').textContent).toBe('Cancel')
  sendKey('Escape')
  expect(action('bind-brake-0').textContent).toBe('Space')
  action('bind-brake-0').click()
  sendKey('k')
  press(1)
  expect(document.activeElement).toBe(action('map-keyboard'))
  expect(save).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  press(1)
  expect(close).toHaveBeenCalledTimes(1)
})

it('makes every category reachable with Tab and moves arrows from the focused category', () => {
  const { root, action } = controls()
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs.every(tab => tab.tabIndex === 0)).toBe(true)
  action('options-tab-audio').focus()
  sendKey('ArrowRight')
  expect(document.activeElement).toBe(action('options-tab-display'))
  expect(action('options-tab-display').getAttribute('aria-selected')).toBe('true')
})

it('can navigate categories, open the mapper, capture B instead of going back and save via the gamepad', () => {
  const { action, press, read, close } = controls()
  action('options-tab-controls').focus()
  press(14)
  expect(document.activeElement).toBe(action('options-tab-display'))
  press(15)
  for (let count = 0; count < 4; count++) press(13)
  expect(document.activeElement).toBe(action('map-gamepad'))
  press(0)
  press(13)
  expect(document.activeElement).toBe(action('bind-left-0'))
  press(0)
  press(1)
  expect(action('bind-left-0').textContent).toBe('B / ○')
  expect(close).not.toHaveBeenCalled()
  expect(read()).toBe(DEFAULT_BINDINGS)
  action('save-bindings').focus()
  press(0)
  expect(read().gamepad.left).toBe(1)
  expect(document.activeElement).toBe(action('map-gamepad'))
})

it('keeps a failed save visible and preserves the active controls', () => {
  const { action, read, root } = controls(false)
  action('map-keyboard').click()
  action('bind-throttle-0').click()
  sendKey('i')
  action('save-bindings').click()
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Couldn’t save')
  expect(read()).toBe(DEFAULT_BINDINGS)
  expect(action('bind-throttle-0').textContent).toBe('I')
})
