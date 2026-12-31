// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { createDriftLibraryModal } from '@/ui/modals/driftLibraryModal'
import { driftCourseSettings } from '@/ui/modals/driftCourseSettings'
import { menus } from '../../qa/visual/menus/registry'
import { disposeMenu } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const course = { id: 'loop', name: 'Harbor Loop', revision: 1, layout: { ...circuit, laps: 1 } }

function setup(saved = false) {
  const actions = { save: vi.fn(), apply: vi.fn(), reset: vi.fn(), close: vi.fn() }
  const settings = driftCourseSettings(saved ? course : undefined, actions)
  const [name, seconds, laps] = settings.form.querySelectorAll('input')
  return { ...settings, ...actions, name: requireFixture(name), seconds: requireFixture(seconds), laps: requireFixture(laps) }
}

it('offers Drift only in owner race and workshop pickers', () => {
  for (const key of ['library', 'workshop', 'drift-picker', 'drift-workshop']) {
    const menu = requireFixture(menus.get(key))()
    expect(!!menu.querySelector('[data-action="library-drift"]')).toBe(key.startsWith('drift-'))
    disposeMenu(menu)
  }
})

it('requires confirmation for a named delete and restores Open on cancel', () => {
  const dispatch = vi.fn()
  const modal = createDriftLibraryModal({ type: 'drift-library', source: 'race', courses: [course] }, dispatch, vi.fn())
  const find = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  const click = (name: string) => requireFixture(find(name)).click()
  expect(find('drift-confirm-delete')).toBeNull()
  expect(find('drift-open-loop')?.ariaLabel).toContain('Harbor Loop, 1 lap')
  click('drift-remove-loop')
  expect(modal.textContent).toContain('Delete “Harbor Loop” from this device?')
  expect(find('drift-open-loop')).toBeNull()
  click('drift-cancel-delete')
  expect(dispatch).not.toHaveBeenCalled()
  click('drift-open-loop')
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'choose-drift-course', id: 'loop' })
  click('drift-remove-loop')
  click('drift-confirm-delete')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'delete-drift-course', id: 'loop' })
})

it('dispatches the selected route when drawing a new Drift course', () => {
  const dispatch = vi.fn()
  const modal = createDriftLibraryModal({ type: 'drift-library', source: 'race', courses: [] }, dispatch, vi.fn())
  const click = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)).click()
  click('drift-draw-sprint')
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'draw-drift-course', route: 'point-to-point' })
  click('drift-draw-circuit')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'draw-drift-course', route: 'circuit' })
})

it('allows an unnamed temporary sprint but blocks invalid limits and blank saves', () => {
  const ui = setup()
  ui.show(sprint)
  expect(ui.laps.parentElement?.hidden).toBe(true)
  ui.store.click()
  expect(ui.save).not.toHaveBeenCalled()
  ui.seconds.value = '301'
  ui.done.click()
  expect(ui.apply).not.toHaveBeenCalled()
  ui.seconds.value = '10'
  ui.done.click()
  expect(ui.apply).toHaveBeenCalledExactlyOnceWith(10, 1)
  expect(ui.close).toHaveBeenCalledOnce()
})

it('keeps one-lap circuits editable and requires a distinct name to save a copy', () => {
  const ui = setup(true)
  ui.show(course.layout)
  expect(ui.laps.parentElement?.hidden).toBe(false)
  const copy = requireFixture(ui.form.querySelector<HTMLButtonElement>('[data-action="drift-save-copy"]'))
  copy.click()
  expect(ui.save).not.toHaveBeenCalled()
  ui.name.value = 'East Lot'
  ui.laps.value = '11'
  copy.click()
  expect(ui.apply).not.toHaveBeenCalled()
  ui.laps.value = '10'
  copy.click()
  expect(ui.apply).toHaveBeenCalledExactlyOnceWith(circuit.seconds, 10)
  expect(ui.save).toHaveBeenCalledExactlyOnceWith('East Lot', true)
})
