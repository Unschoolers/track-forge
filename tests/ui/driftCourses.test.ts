// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { beginDriftDraft } from '@/application/editor/driftDraft'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { editDriftRoad } from '../fixtures/editDriftRoad'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { createDriftModal } from '@/ui/modals/driftModal'
import { createTrackLibraryModal, captureTrackLibraryViewState, type TrackLibraryViewState } from '@/ui/modals/trackLibraryModal'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackKindModal } from '@/ui/editor/trackKind'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import type { TrackLibraryPurpose } from '@/application/appState'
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

function library(purpose: TrackLibraryPurpose = 'race', initial?: TrackLibraryViewState) {
  const drift = vi.fn()
  const ghostTime = vi.fn()
  const state = menuState()
  const track = { ...requireFixture(state.tracks[0]), name: 'Slalom', tags: ['technical', 'drifting'] as const }
  const modal = createTrackLibraryModal({
    ...state, tracks: [track], driftAvailable: true, driftLibrary: { courses: [course] }, overlay: { type: 'track-library', purpose },
  }, { drift, ghostTime, selectForEdit: vi.fn(), selectForRace: vi.fn(), share: vi.fn(), toggleFavorite: vi.fn(),
    importFile: vi.fn(), delete: vi.fn(), close: vi.fn(), create: vi.fn() }, new TrackGeometryService(), initial)
  const action = (key: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${key}"]`))
  const click = (key: string) => action(key).click()
  return { modal, drift, ghostTime, track, action, click }
}

it('offers Drift to players in the race and workshop pickers', () => {
  for (const key of ['library', 'workshop', 'drift-picker', 'drift-workshop']) {
    const menu = requireFixture(menus.get(key))()
    expect(menu.querySelector('[data-action="library-drift"]')).toBeNull()
    expect(!!menu.querySelector('[data-action="library-mode-drift"]')).toBe(key.startsWith('drift-'))
    disposeMenu(menu)
  }
})

it('requires confirmation for a named delete and restores Open on cancel', () => {
  const { modal, drift: dispatch } = library()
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
  const draw = vi.fn()
  const modal = createTrackKindModal(vi.fn(), vi.fn(), false, draw)
  const click = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)).click()
  click('kind-drift')
  click('create-draft')
  expect(draw).toHaveBeenCalledExactlyOnceWith('circuit')
  click('kind-point-to-point')
  click('kind-drift')
  click('create-draft')
  expect(draw).toHaveBeenLastCalledWith('point-to-point')
})

it.each(['race', 'edit'] as const)('distinguishes Drift from ordinary tracks, including legacy tags, in %s', purpose => {
  const { modal, action, click, drift, ghostTime } = library(purpose)
  expect(modal.querySelector('.drift-course-card .drift-card-label svg')).not.toBeNull()
  expect(modal.querySelector('[data-action="library-tag-drifting"]')).toBeNull()
  expect(modal.querySelector('.track-card-tags')?.textContent).toBe('Technical')
  expect(action('drift-open-loop').ariaLabel).toContain(purpose === 'race' ? 'Open Harbor Loop' : 'Edit Harbor Loop')
  click('library-mode-race')
  expect(modal.querySelector('.drift-course-card')).toBeNull()
  expect(modal.textContent).toContain('Slalom')
  click('library-discovery-toggle')
  click('library-filter-downloaded')
  click('library-tag-jumps')
  ghostTime.mockClear()
  click('library-mode-drift')
  expect(modal.dataset.discipline).toBe('drift')
  expect(ghostTime).not.toHaveBeenCalled()
  expect(modal.querySelectorAll('.track-card')).toHaveLength(3)
  expect(modal.textContent).not.toContain('Slalom')
  expect(modal.querySelector<HTMLElement>('.track-library-tags')?.hidden).toBe(true)
  click('library-filter-practice')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(2)
  click('drift-new-sprint')
  expect(drift).toHaveBeenCalledWith({ type: 'new-drift-course', route: 'point-to-point' })
  click('library-filter-mine')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  click('drift-open-loop')
  expect(drift).toHaveBeenCalledWith({ type: 'choose-drift-course', id: course.id })
  click('library-reset-filters')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(3)
  click('library-filter-all')
  expect(modal.dataset.discipline).toBe('all')
  expect(modal.textContent).toContain('Slalom')
})

it('keeps the Drift selection, search and environment when returning to the list', () => {
  const { modal, click } = library()
  click('library-mode-drift')
  click('library-search-toggle')
  const search = requireFixture(modal.querySelector('input[type="search"]'))
  if (!(search instanceof HTMLInputElement)) throw new Error('Missing search')
  search.value = 'harbor'
  search.dispatchEvent(new Event('input'))
  const environment = requireFixture(modal.querySelector<HTMLSelectElement>('.track-library-environment'))
  environment.value = 'cityscape'
  environment.dispatchEvent(new Event('change'))
  const restored = library('race', captureTrackLibraryViewState(modal))
  expect(restored.action('library-mode-drift').getAttribute('aria-pressed')).toBe('true')
  expect(restored.modal.querySelectorAll('.track-card')).toHaveLength(1)
  expect(restored.modal.querySelector('.track-card-name')?.textContent).toBe('Harbor Loop')
})

it.each(['cup', 'nearby', 'nearby-host'] as const)('never offers Drift in %s selection', purpose => {
  const { modal } = library(purpose)
  expect(modal.querySelector('.drift-course-card, [data-action="library-mode-drift"]')).toBeNull()
})

it('frees the retired tag slot without changing a saved track when opening its editor', () => {
  const { track } = library('edit')
  const save = vi.fn()
  const editor = createSavedTagEditor(track, save)
  expect(editor.querySelector('[data-action$="-drifting"]')).toBeNull()
  expect(editor.textContent).toContain('1/3')
  expect(track.tags).toEqual(['technical', 'drifting'])
  expect(save).not.toHaveBeenCalled()
  requireFixture(editor.querySelector<HTMLButtonElement>('[data-action^="save-tags-"]')).click()
  expect(save).toHaveBeenCalledWith(['technical'])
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
  { finished: false, score: 220, title: 'DNF', status: 'Time ran out' },
])('distinguishes a $title result and retries with the selected car', ({ finished, score, title, status }) => {
  const dispatch = vi.fn()
  const result = { finished, score, bestSlide: score, elapsed: finished ? 17.125 : course.layout.seconds, scoringSeconds: finished ? 0 : 2.2 }
  const modal = createDriftModal({ type: 'drift', solo: true, source: 'home', layout: course.layout, course, car: 'yellow', result },
    { snapshot: menuState, dispatch }, vi.fn())
  const click = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)).click()
  expect(modal.querySelector('.drift-points')?.textContent).toBe(title)
  expect(modal.querySelector('.drift-outcome')?.textContent).toBe(status)
  if (!finished) expect(modal.querySelector('.drift-comparison')?.textContent).toBe('220 pts banked')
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
  for (const action of ['undo', 'redo', 'zoom-in', 'fit-track', 'expand-track', 'drift-reverse', 'save-track', 'load-track', 'editor-test-drive']) {
    expect(editor.querySelector(`[data-action="${action}"]`), action).not.toBeNull()
  }
  expect(Array.from(editor.querySelectorAll('[data-tool]'), item => item.getAttribute('data-tool')))
    .toEqual(['draw', 'select', 'insert', 'texture', 'zone', 'pan', 'tree', 'erase'])
  expect(editor.querySelector<HTMLInputElement>('#play-seconds')?.valueAsNumber).toBe(circuit.seconds)
  expect(editor.querySelector<HTMLInputElement>('#drift-laps')?.valueAsNumber).toBe(circuit.laps)
  expect(editor.querySelector('[data-action="editor-review"]')).toBeNull()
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

it('shows the personal best for the selected car and distinguishes an unavailable record', () => {
  const bests = { blue: { score: 1130, elapsed: 10.073 }, red: null }
  const modal = createDriftModal({ type: 'drift', solo: true, car: 'blue', layout: sprint, bests },
    { snapshot: menuState, dispatch: vi.fn() }, vi.fn())
  const hint = requireFixture(modal.querySelector('.drift-hint'))
  const select = (car: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`button[data-car="${car}"]`)).click()
  expect(hint.querySelector('strong')?.textContent).toBe('1,130 pts')
  select('green')
  expect(hint.textContent).toBe('Finish to set a personal best.')
  select('red')
  expect(hint.textContent).toBe('Personal best unavailable on this device.')
  select('blue')
  expect(hint.querySelector('strong')?.textContent).toBe('1,130 pts')
})

it('distinguishes a new personal best from a retained best on timeout and a failed save', () => {
  const finish = requireFixture(menus.get('drift-finish'))()
  const timeout = requireFixture(menus.get('drift-timeout'))()
  expect(finish.querySelector('.drift-outcome')?.textContent).toBe('New personal best')
  expect(finish.querySelector('.drift-comparison')?.textContent).toBe('+236 pts over your best')
  expect(timeout.querySelector('.drift-points')?.textContent).toBe('DNF')
  expect(timeout.querySelector('.drift-retained')?.textContent).toContain('1,366 pts · 00:22.258')
  disposeMenu(finish)
  disposeMenu(timeout)
  const result = { finished: true, score: 12, bestSlide: 12, elapsed: 19, scoringSeconds: 1, bestUnavailable: true } as const
  const modal = createDriftModal({ type: 'drift', solo: true, layout: sprint, result },
    { snapshot: menuState, dispatch: vi.fn() }, vi.fn())
  expect(modal.querySelector('.drift-comparison')?.textContent).toBe('Personal best not saved.')
  expect(modal.querySelector('.drift-points')?.textContent).toBe('12 pts')
})

it('shows a time gain for matching points and keeps sub-millisecond gains visible', () => {
  for (const [previous, delta] of [[20.25, '0.250'], [20.0001, '<0.001']] as const) {
    const result = { finished: true, score: 120, bestSlide: 120, elapsed: 20, scoringSeconds: 1.2,
      newBest: true, previousBest: { score: 120, elapsed: previous } } as const
    const modal = createDriftModal({ type: 'drift', solo: true, layout: sprint, result },
      { snapshot: menuState, dispatch: vi.fn() }, vi.fn())
    expect(modal.querySelector('.drift-comparison')?.textContent).toBe(`${delta} s faster · Same score`)
  }
})

it('uses the four Drift settings on each race picker tile, including after selection changes', () => {
  const state = menuState()
  const modal = createDriftModal({ type: 'drift', solo: true, car: 'blue', layout: sprint },
    { snapshot: () => state, dispatch: vi.fn() }, vi.fn())
  const green = requireFixture(modal.querySelector<HTMLButtonElement>('[data-car="green"]'))
  const tune = requireFixture(modal.querySelector('[data-action="drift-tune"]'))
  const icon = requireFixture(tune.querySelector('svg'))
  green.click()
  expect(tune.querySelector('svg')).toBe(icon)
  expect(green.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
  expect([...green.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => stat.dataset.attribute))
    .toEqual(['steering', 'rearGrip', 'power', 'braking'])
  expect(modal.querySelector('[data-action="drift-tune"]')?.textContent).toBe('Tune Green')
})
