// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Preferences } from '@/application/ports/storage'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { createRaceHud } from '@/ui/screens/raceHud'
import { rewardBackControl } from '@/ui/dialogController'
import { menuState, noop } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'
import { createUiRuntime } from './uiRuntime'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function action(root: HTMLElement, name: string) {
  return requireFixture(root.querySelector<HTMLElement>(`[data-action="${name}"]`))
}

function setSize(root: HTMLElement, size: number) {
  const slider = requireFixture(root.querySelector<HTMLInputElement>('[data-action="touch-control-size"]'))
  slider.value = String(size)
  slider.dispatchEvent(new Event('input'))
}

function geometry(this: HTMLElement) {
  if (this.matches('.race-controls')) return new DOMRect(10, 120, 360, 600)
  if (this.matches('.steering-pad')) return new DOMRect(20, 560, 120, 120)
  if (this.matches('.throttle-button')) return new DOMRect(290, 640, 80, 80)
  if (this.matches('.brake-button')) return new DOMRect(200, 640, 80, 80)
  if (this.matches('.recover-button')) return new DOMRect(270, 580, 52, 52)
  return new DOMRect(this.dataset.action?.endsWith('left') ? 10 : 80, 620, 60, 100)
}

function editor(overrides: Partial<Preferences> = {}) {
  const state = menuState()
  let resize = noop
  const disconnect = vi.fn()
  vi.stubGlobal('innerWidth', 380)
  vi.stubGlobal('innerHeight', 740)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe = noop
    disconnect = disconnect
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(geometry)
  const preferences = vi.fn<(value: Preferences) => void>()
  const modal = createOptionsModal({
    ...state, overlay: { type: 'options', returnTo: 'race' }, preferences: { ...state.preferences, ...overrides },
  }, { close: noop, editPlayerName: noop, previewVolume: noop, setVolume: noop, preferences })
  document.body.append(modal)
  action(modal, 'options-tab-controls').click()
  action(modal, 'controlSize-custom').click()
  resize()
  return { modal, preferences, disconnect, resize: () => resize() }
}

function drag(control: HTMLElement, dx: number, dy: number) {
  Object.assign(control, { setPointerCapture: vi.fn() })
  const send = (type: string, clientX: number, clientY: number) => control.dispatchEvent(new PointerEvent(type,
    { pointerId: 1, pointerType: 'touch', bubbles: true, cancelable: true, clientX, clientY }))
  send('pointerdown', 40, 40)
  send('pointermove', 40 + dx, 40 + dy)
  send('pointerup', 40 + dx, 40 + dy)
}

describe('Custom HUD layout', () => {
  it('cancels edits via the shared Android Back action and preserves selection and focus', () => {
    const { modal, preferences, disconnect } = editor({ controlSize: 'large' })
    expect(modal.querySelector('[data-action="position-throttle"]')).toBeNull()
    expect(modal.querySelector('[data-action="position-left"]')).toBeNull()
    setSize(modal, 125)
    requireFixture(rewardBackControl(modal)).click()
    expect(disconnect).toHaveBeenCalled()
    expect(preferences).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(action(modal, 'controlSize-custom'))
    expect(action(modal, 'controlSize-large').getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps separate drafts on rotation and resets just the visible orientation', () => {
    const { modal, preferences, resize } = editor()
    const wheel = action(modal, 'position-steering')
    drag(wheel, 1000, -1000)
    setSize(modal, 150)
    expect(wheel.style.getPropertyValue('--control-width')).toBe('180px')
    vi.stubGlobal('innerWidth', 860)
    resize()
    setSize(modal, 80)
    action(modal, 'reset-touch-layout').click()
    expect(preferences).not.toHaveBeenCalled()
    action(modal, 'save-touch-layout').click()
    expect(preferences).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      controlSize: 'custom',
      touchLayouts: expect.objectContaining({
        'portrait-drag-auto-left': expect.objectContaining({ steering: { x: 1, y: 0, size: 150 } }),
        'landscape-drag-auto-left': expect.objectContaining({ steering: expect.objectContaining({ size: 100 }) }),
      }),
    }))
  })

  it('applies edited manual buttons to a race and retires custom positioning on unconfigured rotation', () => {
    const { modal, preferences, resize, disconnect } = editor({
      pedalMode: 'manual', steeringLayout: 'buttons', steeringHand: 'right',
    })
    const gas = action(modal, 'position-throttle')
    drag(gas, -100, -300)
    setSize(modal, 130)
    const y = gas.style.getPropertyValue('--control-y')
    expect(y).toBe('208px')
    action(modal, 'position-right').click()
    setSize(modal, 80)
    action(modal, 'save-touch-layout').click()
    const saved = requireFixture(preferences.mock.calls[0]?.[0])
    expect(saved.touchLayouts?.['portrait-buttons-manual-right']).toMatchObject({
      left: { size: 100 }, right: { size: 80 }, throttle: { size: 130 }, brake: { size: 100 },
    })
    const runtime = createUiRuntime()
    const race = createRaceHud({ ...menuState(), preferences: saved }, runtime.raceSession, runtime.raceControls, { pause: noop })
    document.body.append(race.element)
    resize()
    const target = action(race.element, 'throttle')
    expect(target.style.getPropertyValue('--control-y')).toBe(y)
    expect(target.style.getPropertyValue('--control-width')).toBe('104px')
    target.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, pointerType: 'touch' }))
    expect(runtime.raceControls.beginThrottle).toHaveBeenCalledWith(5)
    vi.stubGlobal('innerWidth', 860)
    resize()
    expect(race.element.querySelector('.race-controls[data-positioned]')).toBeNull()
    race.destroy()
    expect(disconnect).toHaveBeenCalledTimes(2)
  })
})
