// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { beginDriftDraft } from '@/application/editor/driftDraft'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { editDriftRoad } from '@/domain/editor/driftRoadEdit'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { createDriftModal } from '@/ui/modals/driftModal'
import { createDriftLibraryModal } from '@/ui/modals/driftLibraryModal'
import { driftCourseSettings } from '@/ui/modals/driftCourseSettings'
import { menus } from '../../qa/visual/menus/registry'
import { disposeMenu, menuState } from '../../qa/visual/menus/fixtures'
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

it.each([
  { finished: true, score: 0, title: '0 pts', status: 'Finished' },
  { finished: false, score: 220, title: 'DNF', status: 'Time ran out · 220 pts banked' },
])('distinguishes a $title result and retries with the selected car', ({ finished, score, title, status }) => {
  const dispatch = vi.fn()
  const result = { finished, score, bestSlide: score, elapsed: finished ? 17.125 : course.layout.seconds, scoringSeconds: finished ? 0 : 2.2 }
  const modal = createDriftModal({ type: 'drift', solo: true, source: 'home', layout: course.layout, course, car: 'yellow', result },
    { snapshot: menuState, dispatch }, vi.fn())
  const click = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)).click()
  expect(modal.querySelector('.drift-points')?.textContent).toBe(title)
  expect(modal.querySelector('.drift-outcome')?.textContent).toBe(status)
  expect(modal.querySelector('.drift-stats')?.textContent).toContain(finished ? '00:17.125' : '00:45.000')
  expect(modal.querySelector('.drift-stats')?.textContent).toContain(finished ? '0.00 s' : '2.20 s')
  expect(modal.querySelector('[data-action="drift-save"]')).toBeNull()
  click('drift-retry')
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'start-drift', car: 'yellow', layout: course.layout })
  click('drift-prepare')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'prepare-drift' })
})

it('uses the Track Editor controls and shared clock for Drift, with no drawing overlay', () => {
  const editor = requireFixture(menus.get('drift-drawing'))()
  expect(editor.matches('[data-screen="editor"][data-editor-game="drift"]')).toBe(true)
  expect(editor.querySelector('canvas, .modal-card')).toBeNull()
  expect(editor.querySelector('.editor-game-name')?.textContent).toBe('Drift')
  for (const action of ['undo', 'redo', 'zoom-in', 'fit-track', 'drift-reverse', 'save-track', 'load-track', 'editor-test-drive']) {
    expect(editor.querySelector(`[data-action="${action}"]`), action).not.toBeNull()
  }
  expect(Array.from(editor.querySelectorAll('[data-tool]'), item => item.getAttribute('data-tool')))
    .toEqual(['draw', 'select', 'insert', 'pan', 'erase'])
  expect(editor.querySelector<HTMLInputElement>('#play-seconds')?.valueAsNumber).toBe(circuit.seconds)
  expect(editor.querySelector<HTMLInputElement>('#drift-laps')?.valueAsNumber).toBe(circuit.laps)
  expect(editor.querySelector('[data-action="expand-track"]')).toBeNull()
  disposeMenu(editor)
})

it('keeps the toolbar in place during a stroke and refreshes it on release', () => {
  const state = beginDriftDraft(menuState(), 'edit', { ...circuit, points: [] })
  const before = { ...state, editor: editDriftRoad(state.editor, { type: 'begin-gesture' }) }
  const sampling = { ...before, editor: editDriftRoad(before.editor, { type: 'add-point', point: requireFixture(circuit.points[0]) }) }
  const released = { ...sampling, editor: editDriftRoad(sampling.editor, { type: 'end-gesture' }) }
  expect(deferEditorDragChrome(before, sampling)).toBe(true)
  expect(deferEditorDragChrome(sampling, released)).toBe(false)
  expect(deferEditorDragChrome(before, { ...sampling, overlay: { type: 'drift-save' } })).toBe(false)
})

it('keeps Play disabled until the draft is valid', () => {
  for (const key of ['drift-blank', 'drift-drawing']) {
    const editor = requireFixture(menus.get(key))()
    const play = requireFixture(editor.querySelector<HTMLButtonElement>('[data-action="editor-test-drive"]'))
    expect(play.disabled).toBe(key === 'drift-blank')
    disposeMenu(editor)
  }
})
