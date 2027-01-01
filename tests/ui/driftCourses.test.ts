// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import { driftEditorState, savedDrift } from '../fixtures/driftEditor'
import { showEditorMenu } from '@/ui/editor/showEditorMenu'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { reduceEditor } from '@/domain/editor/editorState'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { createDriftModal } from '@/ui/modals/driftModal'
import { createTrackLibraryModal, captureTrackLibraryViewState, type TrackLibraryViewState } from '@/ui/modals/trackLibraryModal'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackKindModal } from '@/ui/editor/trackKind'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import type { DriftOverlay, TrackLibraryPurpose } from '@/application/appState'
import { menus } from '../../qa/visual/menus/registry'
import { disposeMenu, menuState } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const course = { id: 'loop', name: 'Harbor Loop', revision: 1, layout: { ...circuit, laps: 1 } }

const savedTrack = savedDrift(course.layout)

function library(purpose: TrackLibraryPurpose = 'race', initial?: TrackLibraryViewState) {
  const drift = vi.fn()
  const ghostTime = vi.fn()
  const select = vi.fn()
  const shared = { share: vi.fn(), toggleFavorite: vi.fn(), publish: vi.fn(), delete: vi.fn() }
  const state = menuState()
  const track = { ...requireFixture(state.tracks[0]), name: 'Slalom', tags: ['technical', 'drifting'] as const }
  const modal = createTrackLibraryModal({
    ...state, tracks: [track, savedTrack], driftAvailable: true, overlay: { type: 'track-library', purpose },
  }, { drift, ghostTime, selectForEdit: select, selectForRace: select, ...shared, importFile: vi.fn(), close: vi.fn(), create: vi.fn() }, new TrackGeometryService(), initial)
  const action = (key: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${key}"]`))
  const click = (key: string) => action(key).click()
  return { modal, select, shared, drift, ghostTime, track, action, click }
}

it('offers Drift to players in the race and workshop pickers', () => {
  for (const key of ['library', 'workshop', 'drift-picker', 'drift-workshop']) {
    const menu = requireFixture(menus.get(key))()
    expect(menu.querySelector('[data-action="library-drift"]')).toBeNull()
    expect(!!menu.querySelector('[data-action="library-mode-drift"]')).toBe(key.startsWith('drift-'))
    disposeMenu(menu)
  }
})

it('uses the standard favorite, share, publish and delete actions for Drift tracks', () => {
  const { click, shared } = library('edit')
  click('favorite-loop')
  expect(shared.toggleFavorite).toHaveBeenCalledWith(savedTrack.id)
  for (const action of ['share', 'publish', 'delete'] as const) {
    click(`${action}-loop`)
    expect(shared[action]).toHaveBeenCalledWith(savedTrack)
  }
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
  const { modal, action, click, drift, ghostTime, select } = library(purpose)
  expect(modal.querySelector('.drift-course-card .drift-card-label svg')).not.toBeNull()
  expect(modal.querySelector('[data-action="library-tag-drifting"]')).toBeNull()
  expect(modal.querySelector('.track-card-tags')?.textContent).toBe('Technical')
  expect(action(`select-${purpose}-loop`).ariaLabel).toContain(purpose === 'race' ? 'Race Harbor Loop, Drift' : 'Edit Harbor Loop, Drift')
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
  expect(modal.querySelectorAll('.track-card')).toHaveLength(0)
  click('library-reset-filters')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(3)
  expect(modal.textContent).not.toContain('Slalom')
  expect(modal.querySelector<HTMLElement>('.track-library-tags')?.hidden).toBe(false)
  click('library-filter-practice')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(2)
  click('drift-new-sprint')
  expect(drift).toHaveBeenCalledWith({ type: 'new-drift-course', route: 'point-to-point' })
  click('library-filter-mine')
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  click(`select-${purpose}-loop`)
  expect(select).toHaveBeenCalledWith(course.id)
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

it.each(['nearby', 'nearby-host'] as const)('uses room selection for saved and practice Drift in %s', purpose => {
  const { click, select, drift } = library(purpose)
  click('library-mode-drift')
  click('select-race-loop')
  expect(select).toHaveBeenCalledWith(savedTrack.id)
  click('select-race-drift-circuit')
  expect(select).toHaveBeenCalledWith('drift-circuit')
  expect(drift).not.toHaveBeenCalled()
})

it('keeps the existing Race-only Cup picker', () => {
  const { modal } = library('cup')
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

it.each(['editor-menu', 'drift-tools'])('renders four selectable test cars in %s', key => {
  const menu = requireFixture(menus.get(key))()
  const group = requireFixture(menu.querySelector('[role="group"][aria-label="Test car"]'))
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button[data-car]')]
  expect(buttons.map(item => item.dataset.car)).toEqual(['blue', 'red', 'green', 'yellow'])
  expect(group.querySelectorAll('img.car-silhouette')).toHaveLength(4)
  for (const item of buttons) {
    item.click()
    expect([...group.querySelectorAll('.active[aria-pressed="true"]')]).toEqual([item])
  }
  disposeMenu(menu)
})

it('dispatches the shared test car command without starting or saving a race', () => {
  const state = driftEditorState()
  const dispatch = vi.fn()
  const menu = showEditorMenu(state, { snapshot: () => state, dispatch }, { close: vi.fn(), share: vi.fn() })
  requireFixture(menu.querySelector<HTMLButtonElement>('[data-car="red"]')).click()
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'select-editor-test-car', car: 'red' })
  expect(menu.querySelector('[data-action="drift-export-cup"]')).toBeNull()
})

it('uses the regular editor menu and name dialog with Drift settings', () => {
  const menu = requireFixture(menus.get('drift-tools'))()
  for (const action of ['menu-save', 'menu-save-as', 'menu-rename', 'menu-share', 'menu-race', 'editor-review',
    'menu-publish', 'menu-environment', 'menu-route-kind', 'drift-export-cup', 'editor-home']) {
    expect(menu.querySelector(`[data-action="${action}"]`), action).not.toBeNull()
  }
  expect(menu.textContent).toContain('Test car')
  expect(menu.textContent).toContain('Edit tags')
  disposeMenu(menu)
  const save = requireFixture(menus.get('drift-settings'))()
  expect(save.querySelector('#track-name-input')).not.toBeNull()
  expect(save.querySelector('[data-action="save-name"]')).not.toBeNull()
  expect(save.querySelector('[data-action^="first-save-tag"]')).not.toBeNull()
  disposeMenu(save)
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
  const state = driftEditorState({ ...circuit, points: [] })
  const before = { ...state, editor: reduceEditor(state.editor, { type: 'begin-gesture' }) }
  const sampling = { ...before, editor: reduceEditor(before.editor, { type: 'add-point', point: requireFixture(circuit.points[0]) }) }
  const released = { ...sampling, editor: reduceEditor(sampling.editor, { type: 'end-gesture' }) }
  expect(deferEditorDragChrome(before, sampling)).toBe(true)
  expect(deferEditorDragChrome(sampling, released)).toBe(false)
  expect(deferEditorDragChrome(before, { ...sampling, overlay: { type: 'editor-menu' } })).toBe(false)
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
  green.click()
  expect(modal.querySelector('[data-action="drift-tune"]')).toBe(tune)
  expect(green.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
  expect([...green.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => stat.dataset.attribute))
    .toEqual(['steering', 'rearGrip', 'power', 'braking'])
  expect(tune.textContent).toBe('Tune')
  expect(tune.getAttribute('aria-label')).toBe('Tune Rally hatch')
})

it('uses the Race setup condition and car actions with the selected Drift car', () => {
  const dispatch = vi.fn()
  const controller = { snapshot: menuState, dispatch }
  const close = vi.fn()
  const initial: DriftOverlay = { type: 'drift', solo: true, car: 'blue', layout: sprint, lighting: 'day', weather: 'clear' }
  const modal = createDriftModal(initial, controller, close)
  document.body.append(modal)
  onTestFinished(() => modal.remove())
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  const click = (action: string) => control(action).click()
  const canvas = requireFixture(modal.querySelector('canvas'))
  const lighting = control('lighting-toggle')
  const weather = control('weather-toggle')
  const red = control('car-red')
  click('car-red')
  click('drift-tune')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'tune-drift', car: 'red' })
  click('drift-appearance')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'appearance-drift', car: 'red' })
  click('lighting-toggle')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-lighting', lighting: 'night', car: 'red' })
  click('weather-toggle')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-weather', weather: 'thunderstorm', car: 'red' })
  weather.focus()
  const changed: DriftOverlay = { ...initial, lighting: 'night', weather: 'snowstorm' }
  const restored = createDriftModal(changed, controller, close, modal)
  expect(restored).toBe(modal)
  expect(restored.querySelector('canvas')).toBe(canvas)
  expect(control('lighting-toggle')).toBe(lighting)
  expect(control('weather-toggle')).toBe(weather)
  expect(control('car-red')).toBe(red)
  expect(document.activeElement).toBe(weather)
  expect(red.getAttribute('aria-pressed')).toBe('true')
  expect(lighting.getAttribute('aria-pressed')).toBe('true')
  expect(weather.dataset.weather).toBe('snowstorm')
  lighting.click()
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-lighting', lighting: 'day', car: 'red' })
  weather.click()
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-weather', weather: 'clear', car: 'red' })
  expect(createDriftModal({ ...changed, car: 'green' }, controller, close, modal)).toBe(modal)
  expect(control('car-green').getAttribute('aria-pressed')).toBe('true')
  click('drift-tune')
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'tune-drift', car: 'green' })
})

it('rebuilds the Drift setup for a different layout or a finish, not for conditions', () => {
  const controller = { snapshot: menuState, dispatch: vi.fn() }
  const close = vi.fn()
  const initial: DriftOverlay = { type: 'drift', solo: true, layout: sprint, car: 'blue' }
  const modal = createDriftModal(initial, controller, close)
  const next = { ...initial, layout: circuit }
  const nextModal = createDriftModal(next, controller, close, modal)
  expect(nextModal).not.toBe(modal)
  const finish = createDriftModal({ ...next, result: {
    finished: true, score: 100, bestSlide: 50, elapsed: 12, scoringSeconds: 2,
  } }, controller, close, nextModal)
  expect(finish).not.toBe(nextModal)
  expect(finish.querySelector('.drift-points')?.textContent).toBe('100 pts')
})

it('shows authoritative Drift stars independently of the local personal best', () => {
  const state = { ...menuState(), career: { owner: 'owner', readOnly: false, error: null, progress: {
    totalXp: 750, mastery: {}, driftMastery: { [driftMasteryCourse(sprint)]: { stars: 3, bestScore: 600 } },
  } } }
  const modal = createDriftModal({ type: 'drift', solo: true, car: 'blue', layout: sprint,
    bests: { blue: { score: 3000, elapsed: 12 } } }, { snapshot: () => state, dispatch: vi.fn() }, vi.fn())
  const mastery = requireFixture(modal.querySelector('.map-mastery'))
  expect(mastery.textContent).toContain('TRACK MASTERY · 3/5')
  expect(mastery.textContent).toContain('Solo 0/5 · Finish with points in the sport coupe')
  expect(modal.querySelector('.setup-mastery-indicator')).toBeNull()
  expect(modal.querySelector('.drift-hint')?.textContent).toContain('3,000 pts')
})

it('updates the verified score target and keeps the car star on the verified car', () => {
  const state = { ...menuState(), career: { owner: 'owner', readOnly: false, error: null, progress: {
    totalXp: 250, mastery: {}, driftMastery: { [driftMasteryCourse(sprint)]: {
      stars: 3, bestScore: 2950, soloBests: { blue: 2950 }, skill: true as const, clean: true as const,
    } },
  } } }
  const modal = createDriftModal({ type: 'drift', solo: true, car: 'blue', layout: sprint },
    { snapshot: () => state, dispatch: vi.fn() }, vi.fn())
  expect(modal.querySelector('.map-mastery')?.textContent).toContain('Beat 2,950 pts with the sport coupe')
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-car="red"]')).click()
  expect(modal.querySelector('.map-mastery')?.textContent).toContain('Score with the muscle car · 1/4 cars')
  expect(modal.querySelector('[data-car="blue"] .setup-mastery-indicator')).not.toBeNull()
  expect(modal.querySelector('[data-car="red"] .setup-mastery-indicator')).toBeNull()
})
