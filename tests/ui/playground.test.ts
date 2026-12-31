// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { menuState, noop } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'
import { arcadeEditor } from '@/application/editor/arcadeDraft'
import { courseSections } from '@/application/playground/sections'
import { initialObjectives } from '@/domain/editor/arcadeObjectives'
import { createEditorState, reduceEditor, type EditorState } from '@/domain/editor/editorState'
import { starterLevel } from '@/domain/playground/levels'
import { MAX_COINS, type PlaygroundRules } from '@/domain/playground/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { EditorInputController } from '@/phaser/input/editorInput'
import { arcadeDock } from '@/ui/editor/arcadeDock'
import { createNameModal } from '@/ui/modals/nameModal'
import { createTrackLibraryModal } from '@/ui/modals/trackLibraryModal'

const geometry = new TrackGeometryService()
const player = { ...menuState(), driftAvailable: true as const }
const owner = { ...player, playgroundAuthor: true as const }
const time = starterLevel('time-bomb', 'grass')

function action(node: HTMLElement, id: string) {
  return requireFixture(node.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}

function change(input: HTMLInputElement, value: number) {
  input.value = String(value)
  input.dispatchEvent(new Event('change'))
}

function dock(rules: PlaygroundRules, index: number) {
  const state = arcadeEditor(owner, time.track, rules)
  const edit = vi.fn()
  const arcadeTool = vi.fn()
  const tool = rules.kind === 'time-bomb' ? 'checkpoint' : 'tree'
  const mode = tool === 'checkpoint' ? 'times' : 'objects'
  const element = arcadeDock(document.createElement('footer'), {
    ...state, editorUi: { ...state.editorUi, tool, arcadeTool: { mode, index } },
  }, geometry.get(time.track), { edit, arcadeTool })
  return { element, edit, arcadeTool }
}

describe('one track editor', () => {
  const overlay = { type: 'track-name', purpose: 'create', returnTo: { type: 'editor-menu' } } as const

  it.each(['time-bomb', 'coin-rush', 'precision-jump'] as const)('offers %s only after the admin selects point to point', game => {
    const choose = vi.fn()
    const view = createNameModal({ ...owner, overlay }, { choose, close: noop, submit: noop })
    expect(view.querySelector('select')).toBeNull()
    expect(view.querySelector('[aria-label="Game"]')).toBeNull()
    expect(action(view, 'kind-circuit').getAttribute('aria-pressed')).toBe('true')
    action(view, 'kind-point-to-point').click()
    expect(action(view, 'kind-race').getAttribute('aria-pressed')).toBe('true')
    action(view, `kind-${game}`).click()
    expect(action(view, 'kind-race').getAttribute('aria-pressed')).toBe('false')
    expect(choose).not.toHaveBeenCalled()
    action(view, 'create-draft').click()
    expect(choose).toHaveBeenCalledWith('point-to-point', game)
  })

  it('clears a game when switching back to a circuit and defaults back to a standard race', () => {
    const choose = vi.fn()
    const view = createNameModal({ ...owner, overlay }, { choose, close: noop, submit: noop })
    action(view, 'kind-point-to-point').click()
    action(view, 'kind-coin-rush').click()
    action(view, 'kind-circuit').click()
    expect(view.querySelector('[aria-label="Game"]')).toBeNull()
    action(view, 'create-draft').click()
    expect(choose).toHaveBeenCalledWith('circuit', undefined)
    action(view, 'kind-point-to-point').click()
    action(view, 'create-draft').click()
    expect(choose).toHaveBeenLastCalledWith('point-to-point', undefined)
  })

  it('lets regular creators choose either route without exposing mini-games', () => {
    const choose = vi.fn()
    const regular = createNameModal({ ...menuState(), overlay }, { choose, close: noop, submit: noop })
    expect(regular.querySelector('[aria-label="Game"]')).toBeNull()
    action(regular, 'kind-point-to-point').click()
    expect(regular.querySelector('[aria-label="Game"]')).toBeNull()
    expect(regular.textContent).not.toContain('Coin Rush')
    action(regular, 'create-draft').click()
    expect(choose).toHaveBeenCalledWith('point-to-point', undefined)
  })

  it.each(['circuit', 'point-to-point'] as const)('draws a new Drift %s from the home creator', route => {
    const choose = vi.fn()
    const drawDrift = vi.fn()
    const view = createNameModal({ ...player, mode: 'home', overlay },
      { drawDrift, choose, close: noop, submit: noop })
    action(view, `kind-${route}`).click()
    expect(view.textContent).not.toContain('Coin Rush')
    action(view, 'kind-drift').click()
    expect(action(view, 'kind-drift').getAttribute('aria-pressed')).toBe('true')
    action(view, 'create-draft').click()
    expect(drawDrift).toHaveBeenCalledExactlyOnceWith(route)
    expect(choose).not.toHaveBeenCalled()
  })

  it('returns to a standard race when Drift is toggled off', () => {
    const choose = vi.fn()
    const drawDrift = vi.fn()
    const view = createNameModal({ ...owner, mode: 'home', overlay },
      { drawDrift, choose, close: noop, submit: noop })
    action(view, 'kind-point-to-point').click()
    action(view, 'kind-drift').click()
    action(view, 'kind-race').click()
    expect(action(view, 'kind-race').getAttribute('aria-pressed')).toBe('true')
    action(view, 'create-draft').click()
    expect(choose).toHaveBeenCalledExactlyOnceWith('point-to-point', undefined)
    expect(drawDrift).not.toHaveBeenCalled()
  })

  it('does not offer Drift when signed out or while saving a copy', () => {
    const regular = createNameModal({ ...menuState(), mode: 'home', overlay },
      { drawDrift: vi.fn(), choose: vi.fn(), close: noop, submit: noop })
    expect(regular.querySelector('[data-action="kind-drift"]')).toBeNull()

    const saveAs = createNameModal({ ...owner, mode: 'home', editor: createEditorState(),
      overlay: { ...overlay, purpose: 'save-as' } }, { drawDrift: vi.fn(), submit: noop, close: noop })
    expect(saveAs.querySelector('[data-action="kind-drift"]')).toBeNull()
  })

  it('offers games only on a point-to-point copy of an ordinary circuit', () => {
    const submit = vi.fn()
    const view = createNameModal({
      ...owner, editor: createEditorState(), overlay: { ...overlay, purpose: 'save-as' },
    }, { submit, close: noop })
    expect(view.querySelector('[aria-label="Game"]')).toBeNull()
    action(view, 'kind-point-to-point').click()
    action(view, 'kind-coin-rush').click()
    action(view, 'save-name').click()
    expect(submit).toHaveBeenCalledWith(expect.any(String), [], 'coin-rush')
  })

  it('copies the open layout with a different game on Save As', () => {
    const submit = vi.fn()
    const state = arcadeEditor(owner, time.track, time.rules)
    const view = createNameModal({ ...state, overlay: { type: 'track-name', purpose: 'save-as', returnTo: { type: 'editor-menu' } } },
      { submit, close: noop })
    expect(view.querySelector('[aria-label="Route type"]')).toBeNull()
    expect(action(view, 'kind-time-bomb').getAttribute('aria-pressed')).toBe('true')
    action(view, 'kind-precision-jump').click()
    action(view, 'save-name').click()
    expect(submit).toHaveBeenCalledWith('Playground Copy', [], 'precision-jump')
  })

  it('edits a section on the road without changing the other grants', () => {
    const { element, edit, arcadeTool } = dock(time.rules, 1)
    expect(element.textContent).toContain('CP 1 → CP 2')
    action(element, 'analysis-next').click()
    expect(arcadeTool).toHaveBeenCalledWith({ mode: 'times', index: 2 })
    change(requireFixture(element.querySelector<HTMLInputElement>('#play-seconds')), 17)
    expect(edit).toHaveBeenCalledWith({ type: 'set-objectives', rules: { ...time.rules, gateSeconds: [17, 5, 5] } })
    const selected = courseSections(time.track, geometry.get(time.track))
    expect(selected.at({ x: 300, y: 25 })).toBe(1)
    expect(selected.samples(1).length).toBeGreaterThan(1)
  })

  it.each(['coin-rush', 'precision-jump'] as const)('changes time and individual size for %s', kind => {
    const rules = starterLevel(kind, 'grass').rules
    const clock = dock(rules, -1)
    const input = requireFixture(clock.element.querySelector<HTMLInputElement>('#play-seconds'))
    change(input, 301)
    expect(clock.edit).not.toHaveBeenCalled()
    change(input, 89)
    expect(clock.edit).toHaveBeenCalledWith({ type: 'set-objectives', rules: { ...rules, seconds: 89 } })
    const item = dock(rules, 0)
    change(requireFixture(item.element.querySelector<HTMLInputElement>('input[type=range]')), 130)
    expect(item.edit.mock.calls[0]?.[0].rules).toMatchObject(kind === 'coin-rush' ?
      { coins: expect.arrayContaining([expect.objectContaining({ scale: 1.3 })]) } : { target: { scale: 1.3 } })
    action(item.element, 'remove-object').click()
    expect(item.arcadeTool).toHaveBeenCalledWith({ mode: 'objects', index: -1 })
  })
})

function inputSession(rules: PlaygroundRules) {
  let editor: EditorState = { ...createEditorState(), objectives: rules }
  const message = vi.fn()
  const select = vi.fn()
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, editor: () => editor, tool: () => 'tree', surface: () => 'street',
    sceneryChoice: () => 'tree', dispatch: command => { editor = reduceEditor(editor, command) },
    arcade: () => ({ selection: { mode: 'objects', index: -1 }, geometry: () => geometry.get(time.track), message, select }),
  })
  const tap = (x: number) => {
    input.pointerDown({ id: 1, x, y: 10 })
    input.pointerUp({ id: 1, x, y: 10 })
  }
  return { input, tap, message, select, current: () => editor }
}

it('places and drags a coin in one undo step per gesture, pinching never commits the preview', () => {
  const { input, tap, current } = inputSession(initialObjectives('coin-rush'))
  tap(100)
  input.pointerDown({ id: 1, x: 100, y: 10 })
  input.pointerMove({ id: 1, x: 190, y: 10 })
  input.pointerUp({ id: 1, x: 200, y: 10 })
  expect(current().objectives).toMatchObject({ coins: [{ x: 200 }] })
  expect(current().history).toHaveLength(2)
  expect(reduceEditor(current(), { type: 'undo' }).objectives).toMatchObject({ coins: [{ x: 100 }] })
  input.pointerDown({ id: 1, x: 200, y: 10 })
  input.pointerMove({ id: 1, x: 220, y: 10 })
  input.pointerDown({ id: 2, x: 50, y: 10 })
  expect(current().objectives).toMatchObject({ coins: [{ x: 200 }] })
  expect(current().trees).toHaveLength(0)
})

it('respects the coin limit and keeps a single jump target', () => {
  const full = inputSession({ kind: 'coin-rush', coins: Array.from({ length: MAX_COINS }, (_, i) => ({ x: i, y: 0 })) })
  full.tap(600)
  expect(full.message).toHaveBeenCalled()
  const jump = inputSession(initialObjectives('precision-jump'))
  jump.tap(100)
  jump.tap(300)
  expect(jump.current().objectives).toEqual({ kind: 'precision-jump', target: { x: 300, y: 10 } })
})

function library(archived = 2, offline = false) {
  const saved = { id: '1', draftKey: 'draft', generation: 2, level: time, name: 'Midnight', createdAt: 8 }
  const open = vi.fn()
  const remove = vi.fn(async () => {})
  const arcade = { load: async () => [saved], published: async () => {
    if (offline) throw new Error('Offline')
    return [{ draftKey: 'draft', generation: archived }]
  }, open, remove }
  const view = createTrackLibraryModal({ ...owner, tracks: [], overlay: { type: 'track-library', purpose: 'edit' } },
    { arcade, close: noop, share: noop, create: noop, importFile: noop, selectForEdit: noop, selectForRace: noop, toggleFavorite: noop, delete: noop }, geometry)
  return { view, open, remove, saved }
}

it('hides published versions without deleting them and opens them under Published', async () => {
  const { view, open, remove, saved } = library()
  await vi.waitFor(() => expect(view.querySelector('.track-list')?.textContent).toContain('No tracks'))
  action(view, 'library-filter-published').click()
  await vi.waitFor(() => expect(view.textContent).toContain('Midnight'))
  action(view, 'edit-arcade-1').click()
  expect(open).toHaveBeenCalledWith(saved)
  action(view, 'library-filter-all').click()
  expect(view.textContent).not.toContain('Midnight')
  expect(remove).not.toHaveBeenCalled()
})

it('keeps newer drafts visible and requires confirmation for a local removal', async () => {
  const { view, remove } = library(1)
  await vi.waitFor(() => expect(view.textContent).toContain('Midnight'))
  action(view, 'remove-arcade-1').click()
  action(view, 'keep-arcade').click()
  expect(remove).not.toHaveBeenCalled()
  action(view, 'remove-arcade-1').click()
  action(view, 'confirm-arcade').click()
  await vi.waitFor(() => expect(view.textContent).not.toContain('Midnight'))
  expect(remove).toHaveBeenCalledWith('1')
})

it('keeps local drafts accessible when publication status is unavailable', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(noop)
  try {
    const { view, remove } = library(2, true)
    await vi.waitFor(() => expect(view.textContent).toContain('Studio unavailable'))
    expect(view.textContent).toContain('Midnight')
    expect(remove).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledOnce()
  } finally {
    warning.mockRestore()
  }
})
