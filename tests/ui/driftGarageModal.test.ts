// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { garageDriftOptions } from '@/ui/garageLaunchActions'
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

it('selects the discipline from the activity while preserving race-only locks', () => {
  const state = { ...menuState(), driftAvailable: true as const }
  const drift = { type: 'garage', returnTo: 'drift', editor: { type: 'drift' } } as const
  expect(garageDriftOptions(state, drift)?.initial).toBe('drift')
  const nearby = { type: 'garage', returnTo: 'nearby', nearbyDrift: true } as const
  expect(garageDriftOptions(state, nearby)?.initial).toBe('drift')
  expect(garageDriftOptions(state, { ...nearby, stockCup: true })).toBeUndefined()
  const arcade = { type: 'garage', returnTo: 'arcade', arcadeReturn: { type: 'arcade' }, car: 'red' } as const
  expect(garageDriftOptions(state, arcade)?.initial).toBe('race')
  for (const returnTo of ['race-setup', 'home', 'nearby'] as const) {
    expect(garageDriftOptions(state, { type: 'garage', returnTo })?.initial).toBe('race')
  }
  for (const returnTo of ['cup', 'pause', 'results'] as const) {
    expect(garageDriftOptions(state, { type: 'garage', returnTo })).toBeUndefined()
  }
  expect(garageDriftOptions({ ...state, driftAvailable: undefined }, drift)).toBeUndefined()
})
