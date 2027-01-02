// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import type { AppOverlay } from '@/application/appState'
import { garageDriftOptions, garageRematchMode } from '@/ui/garageLaunchActions'
import { menuState } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const saved = { ...DEFAULT_DRIFT_BUILDS, yellow: { steering: 1, rearGrip: 8, power: 10, braking: 1 } }

function garage(car: 'green' | 'yellow' = 'green') {
  const save = vi.fn(() => true)
  const close = vi.fn()
  const panel = createGarageModal(undefined, car, { close, save }, { drift: { initial: 'drift', saved } })
  document.body.replaceChildren(panel)
  const button = (action: string) => requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  const tab = (name: 'race' | 'drift') => button(`garage-tune-${name}`).click()
  const sliders = () => [...panel.querySelectorAll<HTMLInputElement>('input[type=range]')]
  const points = () => sliders().map(input => input.valueAsNumber)
  const slide = (index: number, target: number) => {
    const slider = requireFixture(sliders()[index])
    slider.valueAsNumber = target
    slider.dispatchEvent(new Event('input'))
  }
  return { panel, button, slide, points, tab, close, save }
}

it('limits Drift sliders and steppers to 20 points and keeps race defaults untouched', () => {
  const { panel, button, slide, points, save } = garage()
  expect(points()).toEqual([5, 5, 5, 5])
  expect(button('garage-plus-power').disabled).toBe(true)
  expect(button('garage-save').disabled).toBe(true)
  slide(0, 1)
  expect(button('garage-minus-steering').disabled).toBe(true)
  expect(panel.querySelector('.garage-budget-count')?.getAttribute('aria-label')).toBe('4 of 20 points available')
  slide(2, 10)
  expect(points()).toEqual([1, 5, 9, 5])
  button('garage-minus-braking').click()
  button('garage-plus-power').click()
  expect(save).not.toHaveBeenCalled()
  button('garage-save').click()
  expect(save).toHaveBeenCalledExactlyOnceWith(DEFAULT_PLAYER_BUILDS, 'green', {
    ...saved, green: { steering: 1, rearGrip: 5, power: 10, braking: 4 },
  })
  expect(button('garage-save').disabled).toBe(true)
  expect(points()).toEqual([1, 5, 10, 4])
})

it('resets only the active build and discards unsaved drafts on explicit confirmation', () => {
  const { points, button, close, save, tab } = garage('yellow')
  expect(points()).toEqual([1, 8, 10, 1])
  tab('race')
  button('garage-minus-speed').click()
  tab('drift')
  button('garage-reset').click()
  expect(points()).toEqual([5, 5, 5, 5])
  tab('race')
  expect(points()).toEqual([4, 5, 5, 5, 5])
  button('close-dialog').click()
  expect(close).not.toHaveBeenCalled()
  button('garage-discard').click()
  expect(close).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  expect(saved.yellow.power).toBe(10)
})

it('retains both drafts across cars, wallet refreshes and a failed save without sharing brake points', () => {
  const { panel, button, tab, points, save } = garage()
  button('garage-minus-braking').click()
  tab('race')
  expect(points()).toEqual([5, 5, 5, 5, 5])
  expect(button('garage-plus-speed').disabled).toBe(true)
  button('garage-car-red').click()
  button('garage-minus-braking').click()
  button('garage-plus-handling').click()
  refreshGarageModal(panel, undefined, null)
  expect(points()).toEqual([5, 5, 6, 4, 5])
  tab('drift')
  expect(points()).toEqual([5, 5, 5, 5])
  button('garage-car-green').click()
  expect(points()).toEqual([5, 5, 5, 4])
  save.mockReturnValueOnce(false)
  button('garage-save').click()
  expect(button('garage-save').disabled).toBe(false)
  button('garage-save').click()
  expect(save).toHaveBeenLastCalledWith({ ...DEFAULT_PLAYER_BUILDS,
    red: { ...DEFAULT_PLAYER_BUILDS.red, handling: 6, braking: 4 } }, 'green',
  { ...saved, green: { ...saved.green, braking: 4 } })
  expect(button('garage-save').disabled).toBe(true)
})

type Garage = Extract<AppOverlay, { type: 'garage' }>
interface GarageCase {
  overlay: Garage
  initial: 'race' | 'drift' | undefined
  locked: boolean
}

// Adding a Garage entry point requires deciding its controls and car selection.
const entries = {
  home: { overlay: { type: 'garage', returnTo: 'home' }, initial: 'race', locked: false },
  'race-setup': { overlay: { type: 'garage', returnTo: 'race-setup' }, initial: 'race', locked: false },
  drift: { overlay: { type: 'garage', returnTo: 'drift', editor: { type: 'drift' } }, initial: 'drift', locked: false },
  nearby: { overlay: { type: 'garage', returnTo: 'nearby' }, initial: 'race', locked: false },
  arcade: { overlay: { type: 'garage', returnTo: 'arcade', arcadeReturn: { type: 'arcade' }, car: 'red' },
    initial: 'race', locked: false },
  cup: { overlay: { type: 'garage', returnTo: 'cup' }, initial: undefined, locked: true },
  pause: { overlay: { type: 'garage', returnTo: 'pause' }, initial: undefined, locked: false },
  results: { overlay: { type: 'garage', returnTo: 'results' }, initial: undefined, locked: true },
} satisfies { [K in Garage['returnTo']]: GarageCase & { overlay: { returnTo: K } } }

const cases: GarageCase[] = [
  ...Object.values(entries),
  { overlay: { ...entries.nearby.overlay, nearbyDrift: true }, initial: 'drift', locked: false },
  { overlay: { ...entries.nearby.overlay, nearbyDrift: true, stockCup: true }, initial: undefined, locked: true },
  { overlay: { ...entries.cup.overlay, stockCup: true }, initial: undefined, locked: true },
  { overlay: { ...entries.cup.overlay, tunedCup: true }, initial: undefined, locked: true },
]

it.each(cases)('renders Garage controls for $overlay', ({ overlay, initial, locked }) => {
  const state = { ...menuState(), driftAvailable: true as const }
  const drift = garageDriftOptions(state, overlay)
  expect(drift?.initial).toBe(initial)
  const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save: vi.fn() },
    { drift, rematch: garageRematchMode(overlay) })
  // Results omits both arrows. Cup preparation keeps them hidden.
  const arrows = modal.querySelectorAll('[data-action="garage-next"]:not([hidden]), [data-action="garage-previous"]:not([hidden])')
  expect(arrows).toHaveLength(locked ? 0 : 2)
  const driftTab = modal.querySelector('[data-action="garage-tune-drift"]')
  if (initial) {
    expect(driftTab?.getAttribute('aria-pressed')).toBe(String(initial === 'drift'))
    expect(modal.querySelector('[data-action="garage-tune-race"]')?.getAttribute('aria-pressed')).toBe(String(initial === 'race'))
  } else expect(driftTab).toBeNull()
  if (overlay.stockCup) expect(modal.querySelector('[data-action="garage-minus-braking"]')).toBeNull()
})

it('keeps Drift controls unavailable without a Drift profile', () => {
  expect(garageDriftOptions({ ...menuState(), driftAvailable: undefined }, entries.drift.overlay)).toBeUndefined()
})
