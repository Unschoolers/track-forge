// @vitest-environment jsdom

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Preferences } from '@/application/ports/storage'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { BrowserPreferencesRepository } from '@/infrastructure/storage/preferencesRepository'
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
  if (this.matches('.touch-layout-minimap, .race-minimap')) {
    if (this.hidden) return new DOMRect(0, 0, 0, 0)
    return window.innerWidth > window.innerHeight
      ? new DOMRect(260, 135, 100, 110)
      : new DOMRect(20, 135, 100, 110)
  }
  if (this.matches('.steering-pad')) return new DOMRect(20, 560, 120, 120)
  if (this.matches('.throttle-button')) return new DOMRect(290, 640, 80, 80)
  if (this.matches('.brake-button')) return new DOMRect(200, 640, 80, 80)
  if (this.matches('.recover-button')) return new DOMRect(270, 580, 52, 52)
  return new DOMRect(this.dataset.action?.endsWith('left') ? 10 : 80, 620, 60, 100)
}

function mockViewport(width = 380, height = 740) {
  let resize = noop
  const observe = vi.fn()
  const disconnect = vi.fn()
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe = observe
    disconnect = disconnect
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(geometry)
  return { observe, disconnect, resize: () => resize() }
}

function editor(overrides: Partial<Preferences> = {}, width = 380, height = 740) {
  const state = menuState()
  const viewport = mockViewport(width, height)
  const preferences = vi.fn<(value: Preferences) => void>()
  const modal = createOptionsModal({
    ...state, overlay: { type: 'options', returnTo: 'race' }, preferences: { ...state.preferences, ...overrides },
  }, { close: noop, editPlayerName: noop, previewVolume: noop, setVolume: noop, preferences })
  document.body.append(modal)
  action(modal, 'options-tab-controls').click()
  action(modal, 'controlSize-custom').click()
  viewport.resize()
  return { modal, preferences, ...viewport }
}

function drag(control: HTMLElement, dx: number, dy: number) {
  Object.assign(control, { setPointerCapture: vi.fn() })
  const send = (type: string, clientX: number, clientY: number) => control.dispatchEvent(new PointerEvent(type,
    { pointerId: 1, pointerType: 'touch', bubbles: true, cancelable: true, clientX, clientY }))
  send('pointerdown', 40, 40)
  send('pointermove', 40 + dx, 40 + dy)
  send('pointerup', 40 + dx, 40 + dy)
}

function positionedBounds(root: HTMLElement, control: HTMLElement) {
  const area = requireFixture(root.querySelector('.race-controls')).getBoundingClientRect()
  const css = (name: string) => Number.parseFloat(control.style.getPropertyValue(`--control-${name}`))
  return new DOMRect(area.left + css('x'), area.top + css('y'), css('width'), css('height'))
}

function mapClearance(map: DOMRect, control: DOMRect): number {
  return Math.max(map.left - control.right, control.left - map.right,
    map.top - control.bottom, control.top - map.bottom)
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

  it.each([
    ['portrait', 380, 740, 'ArrowLeft'],
    ['landscape', 860, 480, 'ArrowRight'],
  ] as const)('keeps the wheel clear of the %s map during drag, resize and nudges', (_name, width, height, key) => {
    const { modal } = editor({}, width, height)
    const wheel = action(modal, 'position-steering')
    const area = requireFixture(modal.querySelector('.race-controls')).getBoundingClientRect()
    const map = requireFixture(modal.querySelector('.touch-layout-minimap')).getBoundingClientRect()
    const gap = () => {
      const left = area.left + Number.parseFloat(wheel.style.getPropertyValue('--control-x'))
      const right = left + Number.parseFloat(wheel.style.getPropertyValue('--control-width'))
      return Math.max(left - map.right, map.left - right)
    }
    const start = wheel.getBoundingClientRect()
    drag(wheel, map.left + map.width / 2 - start.left - start.width / 2,
      map.top + map.height / 2 - start.top - start.height / 2)
    expect(gap()).toBeCloseTo(4)
    setSize(modal, 145)
    expect(wheel.style.getPropertyValue('--control-width')).toBe('174px')
    expect(gap()).toBeCloseTo(4)
    wheel.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    expect(gap()).toBeCloseTo(4)
  })

  it('restores a saved Recover position without overlapping the minimap in a fresh race HUD', () => {
    window.localStorage.clear()
    onTestFinished(() => window.localStorage.clear())
    const repository = new BrowserPreferencesRepository(new BrowserStorage())
    const { modal, preferences, resize } = editor(repository.load(), 844, 390)
    const recover = action(modal, 'position-recover')
    const map = requireFixture(modal.querySelector('.touch-layout-minimap')).getBoundingClientRect()
    const before = positionedBounds(modal, recover)
    drag(recover, map.left + map.width / 2 - before.left - before.width / 2,
      map.top + map.height / 2 - before.top - before.height / 2)
    const saved = positionedBounds(modal, recover)
    expect([saved.x, saved.y]).not.toEqual([before.x, before.y])
    expect(mapClearance(map, saved)).toBeGreaterThanOrEqual(4)
    action(modal, 'save-touch-layout').click()
    expect(preferences).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ controlSize: 'custom' }))
    expect(repository.save(requireFixture(preferences.mock.calls[0]?.[0]))).toBe(true)
    modal.remove()

    const restored = new BrowserPreferencesRepository(new BrowserStorage()).load()
    expect(restored.controlSize).toBe('custom')
    expect(restored.touchLayouts?.['landscape-drag-auto-left']?.recover).toBeDefined()
    const runtime = createUiRuntime()
    const race = createRaceHud({ ...menuState(), preferences: restored }, runtime.raceSession, runtime.raceControls, { pause: noop })
    document.body.append(race.element)
    try {
      // Rendering itself is covered by browser smoke and raceMinimap tests.
      // Reveal the map in the fake viewport when the fresh HUD becomes ready.
      const raceMap = requireFixture(race.element.querySelector<HTMLElement>('.race-minimap'))
      raceMap.hidden = false
      resize()
      expect(race.element.querySelector('.race-controls[data-positioned]')).not.toBeNull()
      const actual = positionedBounds(race.element, action(race.element, 'recover'))
      // Persisted position fractions are rounded to four decimal places.
      expect(actual.x).toBeCloseTo(saved.x, 0)
      expect(actual.y).toBeCloseTo(saved.y, 0)
      expect(actual.width).toBe(saved.width)
      expect(actual.height).toBe(saved.height)
      expect(mapClearance(raceMap.getBoundingClientRect(), actual)).toBeGreaterThanOrEqual(4)
    } finally {
      race.destroy()
    }
  })

  it('moves a conflicting saved wheel when the race map appears without rewriting the layout', () => {
    const { resize, observe } = mockViewport()
    const state = menuState()
    const layout = { steering: { x: 0, y: 0, size: 100 } }
    const preferences: Preferences = { ...state.preferences, controlSize: 'custom',
      touchLayouts: { 'portrait-drag-auto-left': layout } }
    const runtime = createUiRuntime()
    const race = createRaceHud({ ...state, preferences }, runtime.raceSession, runtime.raceControls, { pause: noop })
    document.body.append(race.element)
    const map = requireFixture(race.element.querySelector<HTMLElement>('.race-minimap'))
    const wheel = requireFixture(race.element.querySelector<HTMLElement>('.steering-pad'))
    expect(observe).toHaveBeenCalledWith(map)
    expect(observe).toHaveBeenCalledWith(map.parentElement)
    map.hidden = true
    resize()
    expect(wheel.style.getPropertyValue('--control-x')).toBe('0px')
    map.hidden = false
    resize()
    // The map ends 110px inside the controls. The closest free spot is just to its right.
    expect(wheel.style.getPropertyValue('--control-x')).toBe('114px')
    expect(preferences.touchLayouts?.['portrait-drag-auto-left']?.steering).toEqual({ x: 0, y: 0, size: 100 })
    race.destroy()
  })
})
