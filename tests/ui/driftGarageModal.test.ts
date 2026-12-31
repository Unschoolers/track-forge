// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { createDriftGarageModal } from '@/ui/modals/driftGarageModal'
import { menuState } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

function garage(car: 'green' | 'yellow' = 'green') {
  const state = menuState()
  const yellow = { steering: 1, rearGrip: 8, power: 10, braking: 1 }
  const preferences = { ...state.preferences, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, yellow } }
  const overlay = { type: 'drift-garage', car, editor: { type: 'drift' } } as const
  const dispatch = vi.fn()
  const close = vi.fn()
  const render = () => createDriftGarageModal(overlay, { snapshot: () => ({ ...state, preferences }), dispatch }, close)
  const panel = render()
  const button = (action: string) => requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  const sliders = [...panel.querySelectorAll<HTMLInputElement>('input[type=range]')]
  const points = () => sliders.map(input => input.valueAsNumber)
  const slide = (index: number, target: number) => {
    const slider = requireFixture(sliders[index])
    slider.valueAsNumber = target
    slider.dispatchEvent(new Event('input'))
  }
  return { panel, button, slide, points, render, close, dispatch, preferences }
}

it('limits sliders and steppers to the same 20 points and dispatches only the saved draft', () => {
  const { panel, button, slide, points, render, dispatch } = garage()
  expect(points()).toEqual([5, 5, 5, 5])
  expect(button('garage-plus-power').disabled).toBe(true)
  expect(button('drift-tuning-save').disabled).toBe(true)
  slide(0, 1)
  expect(button('garage-minus-steering').disabled).toBe(true)
  expect(panel.querySelector('.garage-budget-line')?.textContent).toBe('4 / 20 points free')
  slide(2, 10)
  expect(points()).toEqual([1, 5, 9, 5])
  button('garage-minus-braking').click()
  button('garage-plus-power').click()
  expect(dispatch).not.toHaveBeenCalled()
  button('drift-tuning-save').click()
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({
    type: 'save-drift-build', build: { steering: 1, rearGrip: 5, power: 10, braking: 4 },
  })
  expect(render()).toBe(panel)
  expect(points()).toEqual([1, 5, 10, 4])
})

it('loads the selected setup and keeps reset local when leaving without saving', () => {
  const { points, button, preferences, close, dispatch } = garage('yellow')
  expect(points()).toEqual([1, 8, 10, 1])
  button('drift-tuning-reset').click()
  expect(points()).toEqual([5, 5, 5, 5])
  button('close-dialog').click()
  expect(close).toHaveBeenCalledOnce()
  expect(dispatch).not.toHaveBeenCalled()
  expect(preferences.driftBuilds.yellow.power).toBe(10)
})
