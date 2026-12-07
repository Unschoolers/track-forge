// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Preferences } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { captureTrackLibraryViewState, createTrackLibraryModal } from '@/ui/modals/trackLibraryModal'
import {
  DomUiHost,
  type UiControllerPort,
} from '@/ui/uiHost'
import { createUiRuntime } from './uiRuntime'
import { clampDetachedScrollTopForTest } from './domScrollBehavior'

const ready = createStarterTrack(asTrackId('ready'), 1)
const incomplete = {
  ...createStarterTrack(asTrackId('incomplete'), 2),
  name: 'Sketch',
  recoveryCheckpoints: [],
}
const preferences: Preferences = {
  car: 'blue',
  difficulty: 'normal',
  audioEnabled: true,
  hapticsEnabled: true,
  dynamicZoomEnabled: true,
}

function state(
  overlay: AppSnapshot['overlay'] = { type: 'none' },
): AppSnapshot {
  return {
    mode: 'home',
    paused: false,
    overlay,
    tracks: [ready, incomplete],
    currentTrack: ready,
    editor: createEditorState(ready.points, ready.trees),
    preferences,
    editorUi: {
      tool: 'draw',
      surface: 'street',
      structure: 'overpass',
      terrainBrush: { mode: 'raise', radius: 48 },
      grid: false,
      cameraRequest: null,
      selectedCrossing: null,
      selectedPoint: null,
    },
    scoresByTrack: {
      ready: [
        {
          time: 62.345,
          car: 'green',
          difficulty: 'hard',
          recordedAt: 10,
        },
      ],
    },
    notice: null,
  }
}

function setup(initial = state()) {
  const root = document.createElement('div')
  document.body.replaceChildren(root)
  let listener: ((snapshot: AppSnapshot) => void) | undefined
  const port: UiControllerPort = {
    snapshot: () => initial,
    dispatch: vi.fn<(command: AppCommand) => void>(),
    subscribe: (next) => {
      listener = next
      return () => {
        listener = undefined
      }
    },
  }
  const host = new DomUiHost(
    root,
    port,
    createUiRuntime(),
  )
  host.mount()
  return {
    root,
    port,
    host,
    update: (snapshot: AppSnapshot) => listener?.(snapshot),
  }
}

describe('modal application flows', () => {
  it('mounts Feature Lab only for an authorized account and revokes it in an open Race Setup', () => {
    const ordinary = state({ type: 'race-setup' })
    const { root, port, update, host } = setup(ordinary)
    try {
      expect(root.textContent).not.toContain('Admin Feature Lab')
      expect(root.querySelector('[data-action^="setup-lab-"]')).toBeNull()
      update({ ...ordinary, featureLab: true })
      expect(root.textContent).toContain('Admin Feature Lab')
      const ownerAction = root.querySelector<HTMLButtonElement>('[data-action="setup-lab-yellow:vintage"]')
      if (!ownerAction) throw new Error('Missing owner preview control')
      ownerAction.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'start-feature-lab-race', skinId: 'yellow:vintage' })
      vi.mocked(port.dispatch).mockClear()
      update({ ...ordinary, featureLab: false })
      expect(root.textContent).not.toContain('Admin Feature Lab')
      expect(root.querySelector('[data-action^="setup-lab-"]')).toBeNull()
      ownerAction.click()
      expect(port.dispatch).not.toHaveBeenCalled()
      update({ ...ordinary, featureLab: true })
      expect(root.querySelector('[data-action="setup-lab-yellow:vintage"]')).not.toBeNull()
      ownerAction.click()
      expect(port.dispatch).not.toHaveBeenCalled()
      update(ordinary)
      expect(root.querySelector('[data-action^="setup-lab-"]')).toBeNull()
    } finally { host.destroy() }
  })

  it('offers hosting track selection without solo start or unrelated sharing actions', () => {
    const { root, port, update } = setup(state({ type: 'track-library', purpose: 'nearby-host' }))
    expect(root.textContent).toContain('Choose a track to host')
    expect(root.querySelector('[data-action="share-ready"]')).toBeNull()
    expect(root.querySelector('[data-action="send-nearby-ready"]')).toBeNull()
    expect(root.querySelector('[data-action="setup-start"]')).toBeNull()
    expect(root.querySelector('[data-action="select-race-ready"]')?.getAttribute('aria-label')).toBe('Host Starter Circuit')
    root.querySelector<HTMLButtonElement>('[data-action="select-race-ready"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-track-for-race', id: ready.id })
    update(state({ type: 'race-setup' }))
    expect(root.querySelector('[data-action="setup-start"]')).not.toBeNull()
    expect(root.querySelector('[data-action="host-nearby"]')).toBeNull()
  })

  it('chooses the track environment and shows its scenery in the editor', () => {
    const initial: AppSnapshot = { ...state({ type: 'editor-menu' }), mode: 'editor' }
    const { root, port, update, host } = setup(initial)
    const environment = root.querySelector<HTMLSelectElement>('[data-action="menu-environment"]')
    if (!environment) throw new Error('Missing environment selector')
    expect([...environment.options].map(option => option.textContent)).toEqual(['Grass', 'Cityscape', 'Desert', "Kids' Room"])
    expect(environment.value).toBe('grass')
    environment.value = 'kids-room'
    environment.dispatchEvent(new Event('change'))
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor', command: { type: 'set-environment', environmentId: 'kids-room' },
    })
    environment.value = 'cityscape'
    environment.dispatchEvent(new Event('change'))
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor', command: { type: 'set-environment', environmentId: 'cityscape' },
    })

    update({
      ...initial,
      overlay: { type: 'none' },
      editor: { ...initial.editor, environmentId: 'cityscape' },
      editorUi: { ...initial.editorUi, tool: 'tree', sceneryChoice: 'desert-cactus' },
    })
    expect(root.querySelector('[data-tool="tree"]')?.getAttribute('aria-label')).toBe('Scenery')
    expect(root.querySelector('[data-editor-context-dock]')?.getAttribute('data-layout')).toBe('two-row')
    expect(root.querySelector('[data-scenery-kind="tree"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(root.querySelectorAll('[data-scenery-kind]')).toHaveLength(6)
    expect(root.querySelector('[data-scenery-kind="desert-cactus"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[data-scenery-kind="city-bus-stop"]')?.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Erase scenery"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-scenery', choice: 'city-bus-stop' })
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-scenery', choice: 'erase-scenery' })
    update({ ...initial, overlay: { type: 'none' }, editor: { ...initial.editor, environmentId: 'desert' },
      editorUi: { ...initial.editorUi, tool: 'tree', sceneryChoice: 'city-bus-stop' } })
    expect(root.querySelector('[data-scenery-kind="desert-cactus"]')).not.toBeNull()
    expect(root.querySelector('[data-scenery-kind="city-bus-stop"]')).toBeNull()
    update({
      ...initial,
      overlay: { type: 'none' },
      editor: { ...initial.editor, environmentId: 'kids-room' },
      editorUi: { ...initial.editorUi, tool: 'tree', sceneryChoice: 'tree' },
    })
    expect(root.querySelector('[data-scenery-kind="tree"]')).toBeNull()
    expect(root.querySelector('[data-scenery-kind="kids-blocks"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(root.querySelectorAll('[data-scenery-kind]')).toHaveLength(7)
    expect(root.querySelector('.editor-scenery-choices-kids-room')).not.toBeNull()
    host.destroy()
  })

  it('opens track selection and options from the home screen', () => {
    const { root, port } = setup()

    root.querySelector<HTMLButtonElement>('[data-action="race"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="editor"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="options"]')?.click()

    expect(port.dispatch).toHaveBeenNthCalledWith(1, {
      type: 'open-track-library',
      purpose: 'race',
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(2, {
      type: 'open-track-library',
      purpose: 'edit',
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(3, {
      type: 'open-options',
      returnTo: 'home',
    })
  })

  it('keeps race readiness accessible without cluttering saved cards with times', async () => {
    const { root, port, host } = setup(
      state({ type: 'track-library', purpose: 'race' }),
    )

    expect(root.textContent).toContain('Starter Circuit')
    const raceTile = root.querySelector<HTMLButtonElement>('[data-action="select-race-ready"]')
    expect(raceTile?.getAttribute('aria-label')).toBe('Race Starter Circuit')
    expect(raceTile?.querySelector('svg path')).not.toBeNull()
    expect(root.querySelector('[data-action="select-race-incomplete"] svg path')).not.toBeNull()
    expect(root.querySelectorAll('.track-card svg.track-preview').length).toBeGreaterThan(2)
    const share = root.querySelector<HTMLButtonElement>('[data-action="share-ready"]')
    expect(share?.getAttribute('aria-label')).toBe('Share Starter Circuit')
    expect(share?.textContent).toBe('SHARE')
    expect(share?.querySelector('svg path')).not.toBeNull()
    expect(raceTile?.firstElementChild?.classList.contains('track-preview')).toBe(true)
    expect(root.querySelectorAll('.track-list > .results-heading')).toHaveLength(0)
    expect(raceTile?.contains(share ?? null)).toBe(false)
    const overflow = share?.closest<HTMLDetailsElement>('details.track-card-overflow')
    expect(overflow).not.toBeNull()
    if (!overflow) throw new Error('Saved track share action must be in its overflow menu')
    overflow.open = true
    share?.click()
    expect(overflow.open).toBe(false)
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-share', track: ready, challenge: undefined })
    expect(root.querySelector('[data-action="export-ready"]')).toBeNull()
    expect(root.querySelector('[data-action^="select-race-"]')).not.toBeNull()
    expect(root.querySelector('.track-library-modal')?.textContent).not.toContain('01:02.345')
    expect(root.textContent).toContain('INCOMPLETE · Add checkpoints')
    expect(
      root.querySelector<HTMLButtonElement>(
        '[data-action="select-race-incomplete"]',
      )?.disabled,
    ).toBe(true)

    root
      .querySelector<HTMLButtonElement>('[data-action="select-race-ready"]')
      ?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'select-track-for-race',
      id: ready.id,
    })
    host.destroy()
  })

  it('offers deletion in the race picker but not for official or nearby selection tracks', () => {
    const { root, port, update } = setup(state({ type: 'track-library', purpose: 'race' }))
    expect(root.querySelectorAll('[data-action^="delete-"]')).toHaveLength(2)
    root.querySelector<HTMLButtonElement>('[data-action="delete-ready"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'delete-track', id: ready.id })
    update(state({ type: 'track-library', purpose: 'nearby' }))
    expect(root.querySelector('[data-action^="delete-"]')).toBeNull()
  })

  it('offers EDIT in the race picker even for an incomplete personal track', () => {
    const { root, port } = setup(state({ type: 'track-library', purpose: 'race' }))
    const edit = root.querySelector<HTMLButtonElement>('[data-action="edit-incomplete"]')
    const racing = root.querySelector<HTMLButtonElement>('[data-action="select-race-incomplete"]')
    expect(racing?.disabled).toBe(true)
    expect(edit?.getAttribute('aria-label')).toBe('Edit Sketch')
    const overflow = edit?.closest<HTMLDetailsElement>('details.track-card-overflow')
    if (!overflow) throw new Error('Missing incomplete track actions menu')
    overflow.open = true
    edit?.click()
    expect(overflow.open).toBe(false)
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-track-for-edit', id: incomplete.id })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'select-track-for-race', id: incomplete.id })
  })

  it('never overlaps the editor Tools and View drawers', () => {
    const { root, host } = setup({ ...state(), mode: 'editor' })
    const tools = root.querySelector<HTMLDetailsElement>('.editor-toolbox-drawer')
    const view = root.querySelector<HTMLDetailsElement>('.editor-view-drawer')
    if (!tools || !view) throw new Error('Missing editor drawers')
    tools.querySelector('summary')?.click()
    expect(tools.open).toBe(true)
    view.querySelector('summary')?.click()
    expect(view.open).toBe(true)
    expect(tools.open).toBe(false)
    tools.querySelector('summary')?.click()
    expect(tools.open).toBe(true)
    expect(view.open).toBe(false)
    tools.querySelector('summary')?.click()
    expect(tools.open).toBe(false)
    host.destroy()
  })

  it('keeps track management in one compact editor menu and the map title read-only', () => {
    const { root, port, host } = setup({ ...state({ type: 'editor-menu' }), mode: 'editor' })
    const menu = root.querySelector('[role="dialog"][aria-label="Editor menu"]')
    expect(menu?.querySelector('.editor-menu-name strong')?.textContent).toBe(ready.name)
    expect(root.querySelector('.topbar-title')?.tagName).toBe('SPAN')
    for (const action of ['editor-options', 'menu-choose', 'menu-export', 'rename-track']) {
      expect(root.querySelector(`[data-action="${action}"]`)).toBeNull()
    }
    expect(menu?.querySelector('[data-action="menu-share"] svg path')).not.toBeNull()
    menu?.querySelector<HTMLButtonElement>('[data-action="menu-rename"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-name', purpose: 'rename' })
    menu?.querySelector<HTMLButtonElement>('[data-action="menu-save-as"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-name', purpose: 'save-as' })
    const route = menu?.querySelector<HTMLSelectElement>('[data-action="menu-route-kind"]')
    if (!route) throw new Error('Missing route selector')
    expect(route.value).toBe('circuit')
    route.value = 'point-to-point'
    route.dispatchEvent(new Event('change'))
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor', command: { type: 'set-route-kind', routeKind: 'point-to-point' },
    })
    host.destroy()
  })

  it('shows Save As and view controls for a shared original', () => {
    const { root, port, host } = setup({
      ...state({ type: 'editor-menu' }),
      mode: 'editor', currentTrack: { ...ready, origin: 'imported' },
    })
    expect(root.querySelector('.status-pill')?.textContent).toContain('read-only')
    for (const action of ['save-track', 'clear-track', 'menu-save', 'menu-rename', 'menu-environment', 'undo', 'expand-track']) {
      expect(root.querySelector(`[data-action="${action}"]`)).toBeNull()
    }
    expect(root.querySelector('[data-action="zoom-in"]')).not.toBeNull()
    expect(root.querySelector('[data-action="save-as-track"]')?.getAttribute('aria-label')).toBe('Save as new track')
    root.querySelector<HTMLButtonElement>('[data-action="menu-save-as"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-name', purpose: 'save-as' })
    host.destroy()
  })

  it('offers RACE TRACK in the editor menu without starting racing directly', () => {
    const { root, port } = setup({ ...state({ type: 'editor-menu' }), mode: 'editor' })
    const button = root.querySelector<HTMLButtonElement>('[data-action="menu-race"]')
    expect(button?.textContent).toBe('RACE TRACK')
    button?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'race-current-track' })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'start-race' })
  })

  it('makes edit the main card action with a separate favorite star and overflow management', () => {
    const { root, port } = setup(state({ type: 'track-library', purpose: 'edit' }))
    const card = root.querySelector('.track-card')
    const actions = card?.querySelectorAll<HTMLButtonElement>('.track-icon-action')
    expect([...actions ?? []].map(action => action.textContent)).toEqual(['SHARE', 'Publish', 'DELETE'])
    for (const action of actions ?? []) {
      expect(action.querySelector('svg path')).not.toBeNull()
      expect(action.getAttribute('aria-label')).toBeTruthy()
    }
    const publish = card?.querySelector<HTMLButtonElement>('[data-action="publish-incomplete"]')
    expect(publish).not.toBeNull()
    publish?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-publication', track: incomplete })
    const select = card?.querySelector('.track-card-select')
    expect(select?.children[0]?.classList.contains('track-preview')).toBe(true)
    expect(select?.children[1]?.classList.contains('track-card-copy')).toBe(true)
    expect(root.textContent).not.toContain('RACE READY')
    expect(root.textContent).not.toContain('BEST')
    expect(root.querySelector('[data-environment="grass"]')).not.toBeNull()
    const favorite = root.querySelector<HTMLButtonElement>('[data-action="favorite-incomplete"]')
    expect(favorite?.getAttribute('aria-pressed')).toBe('false')
    favorite?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'toggle-track-favorite', id: incomplete.id })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'select-track-for-edit', id: incomplete.id })
    root.querySelector<HTMLButtonElement>('[data-action="select-edit-ready"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-track-for-edit', id: ready.id })
  })

  it('only keeps one track overflow menu open at a time', () => {
    const { root } = setup(state({ type: 'track-library', purpose: 'edit' }))
    const menus = [...root.querySelectorAll<HTMLDetailsElement>('.track-card-overflow')]
    expect(menus).toHaveLength(2)
    const first = menus[0]
    const second = menus[1]
    if (!first || !second) throw new Error('Expected two track action menus')

    first.querySelector('summary')?.click()
    expect(first.open).toBe(true)
    second.querySelector('summary')?.click()
    expect(first.open).toBe(false)
    expect(second.open).toBe(true)
    first.querySelector('summary')?.click()
    expect(first.open).toBe(true)
    expect(second.open).toBe(false)
    first.querySelector('summary')?.click()
    expect(first.open).toBe(false)
  })

  it('shows favorite tracks first and labels environment colors without affecting modified dates', () => {
    const favorites = { ...state({ type: 'track-library', purpose: 'edit' }),
      preferences: { ...preferences, favoriteTrackIds: [ready.id] } }
    const { root } = setup(favorites)
    const cards = [...root.querySelectorAll('.track-card')]
    expect(cards[0]?.querySelector('[data-action="select-edit-ready"]')).not.toBeNull()
    expect(cards[0]?.querySelector('[data-action="favorite-ready"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(cards[0]?.querySelector('.track-environment-dot')?.getAttribute('title')).toBe('Grass')
    expect(cards[0]?.querySelector('.track-card-name')?.textContent).toBe('Starter Circuit')
  })

  it('filters the library by favorites and circuit or creator name', () => {
    const favoriteState = {
      ...state({ type: 'track-library', purpose: 'edit' }),
      tracks: [{ ...ready, creator: { id: 'creator-alex', name: 'Alex' } }, incomplete],
      preferences: { ...preferences, favoriteTrackIds: [ready.id] },
    }
    const { root } = setup(favoriteState)
    const favorites = root.querySelector<HTMLButtonElement>('[data-action="library-filter-favorites"]')
    favorites?.click()
    expect(favorites?.getAttribute('aria-pressed')).toBe('true')
    expect(root.querySelectorAll('.track-card')).toHaveLength(1)
    expect(root.querySelector('[data-action="select-edit-ready"]')).not.toBeNull()

    const search = root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
    const toggle = root.querySelector<HTMLButtonElement>('[data-action="library-search-toggle"]')
    if (!search || !toggle) throw new Error('Missing track search')
    expect(search.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(search)
    toggle.click()
    expect(search.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(search)
    search.value = 'Alex'
    search.dispatchEvent(new Event('input'))
    expect(root.querySelectorAll('.track-card')).toHaveLength(1)
    expect(root.querySelector('.track-card-creator')?.textContent).toContain('Alex')
    search.value = 'not found'
    search.dispatchEvent(new Event('input'))
    expect(root.querySelector('.track-list .empty-state')?.textContent).toBe('No circuits match this view.')
    root.querySelector<HTMLButtonElement>('[data-action="library-filter-all"]')?.click()
    expect(root.querySelectorAll('.track-card')).toHaveLength(0)
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(search.hidden).toBe(true)
    expect(search.value).toBe('')
    expect(root.querySelectorAll('.track-card')).toHaveLength(2)
    expect(document.activeElement).toBe(toggle)
  })

  it('adds and removes a maximum-length favorite through the race library while preserving search and scroll', () => {
    const restoreScrollBehavior = clampDetachedScrollTopForTest()
    const track = { ...ready, name: 'A Long Track Title at Max Length', origin: 'local' as const }
    const initial = { ...state({ type: 'track-library', purpose: 'race' }), tracks: [track] }
    const { root, port, update, host } = setup(initial)
    const click = (action: string) => {
      const control = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!control) throw new Error('Missing control: ' + action)
      control.click()
    }
    const cards = () => root.querySelectorAll('.track-card')
    const search = () => root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
    const body = () => root.querySelector<HTMLElement>('.track-library-modal .modal-body')
    try {
      const total = cards().length
      expect(total).toBeGreaterThan(1)
      click('library-filter-favorites')
      expect(cards()).toHaveLength(0)
      expect(root.querySelector('.empty-state')?.textContent).toBeTruthy()
      click('library-filter-all')
      const add = root.querySelector<HTMLButtonElement>('[data-action="favorite-ready"]')
      expect(add?.getAttribute('aria-label')).toBe('Add ' + track.name + ' to favorites')
      add?.click()
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'toggle-track-favorite', id: track.id })
      const favorited = { ...initial, preferences: { ...preferences, favoriteTrackIds: [track.id] } }
      update(favorited)
      click('library-filter-favorites')
      expect(cards()).toHaveLength(1)
      click('library-search-toggle')
      const input = search()
      if (!input) throw new Error('Missing search')
      expect(document.activeElement).toBe(input)
      input.value = 'No such track 42'
      input.dispatchEvent(new Event('input'))
      expect(cards()).toHaveLength(0)
      input.value = track.name
      input.dispatchEvent(new Event('input'))
      expect(cards()).toHaveLength(1)
      click('library-search-toggle')
      expect(search()?.hidden).toBe(true)
      expect(search()?.value).toBe('')
      expect(cards()).toHaveLength(1)
      const remove = root.querySelector<HTMLButtonElement>('[data-action="favorite-ready"]')
      expect(remove?.getAttribute('aria-label')).toBe('Remove ' + track.name + ' from favorites')
      const scroller = body()
      if (!scroller) throw new Error('Missing library body')
      scroller.scrollTop = 115
      remove?.click()
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'toggle-track-favorite', id: track.id })
      update(initial)
      expect(cards()).toHaveLength(0)
      expect(body()?.scrollTop).toBe(115)
      click('library-filter-all')
      expect(cards()).toHaveLength(total)
    } finally {
      host.destroy()
      root.remove()
      restoreScrollBehavior()
    }
  })

  it('quick filters all, personal and downloaded tracks in race selection', () => {
    const local = { ...ready, id: asTrackId('personal-track'), name: 'Personal Circuit', origin: 'local' as const }
    const downloaded = { ...ready, id: asTrackId('downloaded-track'), name: 'Downloaded Circuit', origin: 'imported' as const }
    const seeded = { ...ready, id: asTrackId('official-library-test'), name: 'Official Circuit', origin: 'seeded' as const }
    const initial = { ...state({ type: 'track-library', purpose: 'race' }), tracks: [local, downloaded, seeded] }
    const { root } = setup(initial)
    const allCount = root.querySelectorAll('.track-card').length
    expect(allCount).toBeGreaterThan(3)

    root.querySelector<HTMLButtonElement>('[data-action="library-filter-mine"]')?.click()
    expect(root.querySelector<HTMLButtonElement>('[data-action="library-filter-mine"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(root.querySelectorAll('.track-card')).toHaveLength(1)
    expect(root.querySelector('[data-action="select-race-personal-track"]')).not.toBeNull()

    root.querySelector<HTMLButtonElement>('[data-action="library-filter-downloaded"]')?.click()
    expect(root.querySelectorAll('.track-card')).toHaveLength(1)
    expect(root.querySelector('[data-action="select-race-downloaded-track"]')?.getAttribute('aria-label')).toBe('Race Downloaded Circuit')
    expect(root.textContent).toContain('Shared original · read-only')

    root.querySelector<HTMLButtonElement>('[data-action="library-filter-all"]')?.click()
    expect(root.querySelectorAll('.track-card')).toHaveLength(allCount)
  })

  it('restores active search on return from race setup and resets it on a new visit', () => {
    const restoreScrollBehavior = clampDetachedScrollTopForTest()
    const initial = state({ type: 'track-library', purpose: 'race' })
    const { root, update, host } = setup(initial)
    document.body.append(root)
    try {
      root.querySelector<HTMLButtonElement>('[data-action="library-search-toggle"]')?.click()
      const search = root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
      if (!search) throw new Error('Missing track search')
      search.value = 'Starter'
      search.dispatchEvent(new Event('input'))
      const body = root.querySelector<HTMLElement>('.track-library-modal .modal-body')
      if (!body) throw new Error('Missing track library body')
      body.scrollTop = 125
      update(state({ type: 'race-setup' }))
      update(initial)
      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.value).toBe('Starter')
      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.hidden).toBe(false)
      expect(root.querySelector<HTMLElement>('.track-library-modal .modal-body')?.scrollTop).toBe(125)
      update(state())
      update(initial)
      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.value).toBe('')
      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.hidden).toBe(true)
      expect(root.querySelector<HTMLElement>('.track-library-modal .modal-body')?.scrollTop).toBe(0)
    } finally {
      host.destroy()
      root.remove()
      restoreScrollBehavior()
    }
  })

  it('restores library scroll after returning from track sharing', () => {
    const restoreScrollBehavior = clampDetachedScrollTopForTest()
    const initial = state({ type: 'track-library', purpose: 'edit' })
    const { root, update, host } = setup(initial)
    document.body.append(root)
    try {
      const body = root.querySelector<HTMLElement>('.track-library-modal .modal-body')
      if (!body) throw new Error('Missing track library body')
      body.scrollTop = 90
      update(state({
        type: 'track-share', track: ready,
        returnTo: { type: 'track-library', purpose: 'edit' },
      }))
      update(initial)
      expect(root.querySelector<HTMLElement>('.track-library-modal .modal-body')?.scrollTop).toBe(90)
    } finally {
      host.destroy()
      root.remove()
      restoreScrollBehavior()
    }
  })

  it('keeps the search query and favorites filter when a favorite update rerenders the library', () => {
    const restoreScrollBehavior = clampDetachedScrollTopForTest()
    const initial = {
      ...state({ type: 'track-library', purpose: 'edit' }),
      tracks: [{ ...ready, creator: { id: 'creator-alex', name: 'Alex' } }, incomplete],
    }
    const { root, update, host } = setup(initial)
    document.body.append(root)
    try {
      root.querySelector<HTMLButtonElement>('[data-action="library-filter-favorites"]')?.click()
      root.querySelector<HTMLButtonElement>('[data-action="library-filter-mine"]')?.click()
      root.querySelector<HTMLButtonElement>('[data-action="library-search-toggle"]')?.click()
      const search = root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
      if (!search) throw new Error('Missing track search')
      search.value = 'Alex'
      search.dispatchEvent(new Event('input'))
      const body = root.querySelector<HTMLElement>('.track-library-modal .modal-body')
      if (!body) throw new Error('Missing track library body')
      body.scrollTop = 115

      update({ ...initial, preferences: { ...preferences, favoriteTrackIds: [ready.id] } })

      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.value).toBe('Alex')
      expect(root.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')?.hidden).toBe(false)
      expect(root.querySelector<HTMLButtonElement>('[data-action="library-filter-favorites"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(root.querySelector<HTMLButtonElement>('[data-action="library-filter-mine"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(root.querySelectorAll('.track-card')).toHaveLength(1)
      expect(root.querySelector('[data-action="select-edit-ready"]')).not.toBeNull()
      expect(root.querySelector<HTMLElement>('.track-library-modal .modal-body')?.scrollTop).toBe(115)
    } finally {
      host.destroy()
      root.remove()
      restoreScrollBehavior()
    }
  })

  it('keeps imported shared tracks marked read-only and offers View as the main action', () => {
    const shared = { ...ready, id: asTrackId('shared-track'), origin: 'imported' as const }
    const { root, port } = setup({
      ...state({ type: 'track-library', purpose: 'edit' }),
      tracks: [shared],
    })
    expect(root.textContent).toContain('Shared original · read-only')
    expect(root.querySelector('[data-action="select-edit-shared-track"]')?.getAttribute('aria-label')).toBe('View Starter Circuit')
    root.querySelector<HTMLButtonElement>('[data-action="select-edit-shared-track"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-track-for-edit', id: shared.id })
  })

  it('shows the selected car and lighting in the race setup flyover', () => {
    const initial = state({ type: 'race-setup' })
    const { root, host, update, port } = setup(initial)
    const preview = root.querySelector<HTMLCanvasElement>('canvas.race-flyover')
    expect(preview?.getAttribute('aria-label')).toBe('Daytime flyover of Starter Circuit')
    expect(preview?.dataset.car).toBe('blue')
    const toggle = root.querySelector<HTMLButtonElement>('[data-action="lighting-toggle"]')
    expect(toggle?.textContent).toBe('Day')
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    toggle?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-race-lighting', lighting: 'night' })
    update({ ...initial, raceLighting: 'night', preferences: { ...initial.preferences, car: 'red' } })
    const night = root.querySelector<HTMLCanvasElement>('canvas.race-flyover')
    expect(night?.getAttribute('aria-label')).toBe('Nighttime flyover of Starter Circuit')
    expect(night?.dataset.car).toBe('red')
    const nightToggle = root.querySelector<HTMLButtonElement>('[data-action="lighting-toggle"]')
    expect(nightToggle?.getAttribute('aria-pressed')).toBe('true')
    expect(nightToggle).toBe(toggle)
    expect(night).toBe(preview)
    nightToggle?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-race-lighting', lighting: 'day' })
    update({ ...initial, overlay: { type: 'options', returnTo: 'race-setup' } })
    expect(root.querySelector('canvas.race-flyover')).toBeNull()
    host.destroy()
  })

  it('creates, renames, and confirms deletion through dialogs', () => {
    const { root, port, update } = setup(state({ type: 'track-library', purpose: 'edit' }))

    root.querySelector<HTMLButtonElement>('[data-action="new-track"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'start-track-draft',
    })

    update(
      { ...state({
        type: 'track-name',
        purpose: 'first-save',
        returnTo: { type: 'none' },
      }), mode: 'editor' },
    )
    const input = root.querySelector<HTMLInputElement>('[name="track-name"]')
    if (input) input.value = 'Coastal Run'
    root.querySelector<HTMLButtonElement>('[data-action="first-save-tag-technical"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="first-save-tag-jumps"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="first-save-tag-bridges"]')?.click()
    expect(root.querySelector<HTMLButtonElement>('[data-action="first-save-tag-drifting"]')?.disabled).toBe(true)
    root.querySelector<HTMLButtonElement>('[data-action="save-name"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'save-new-track',
      name: 'Coastal Run',
      tags: ['technical', 'jumps', 'bridges'],
    })

    update(state({ type: 'track-library', purpose: 'edit' }))
    root
      .querySelector<HTMLButtonElement>('[data-action="delete-ready"]')
      ?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'delete-track', id: ready.id })
    const confirmation = state({ type: 'track-delete', track: ready, returnTo: { type: 'track-library', purpose: 'edit' } })
    update(confirmation)
    expect(root.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Delete track?')
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain(ready.name)
    expect(document.activeElement?.getAttribute('data-action')).toBe('cancel-track-delete')
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'confirm-track-delete', id: ready.id })
    root.querySelector<HTMLButtonElement>('[data-action="cancel-track-delete"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'close-overlay' })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'confirm-track-delete', id: ready.id })
    root.querySelector<HTMLButtonElement>('[data-action="confirm-track-delete"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'confirm-track-delete', id: ready.id })
  })

  it('keeps laps, car and race mode in setup while leaving AI difficulty in Options', () => {
    const { root, port, update } = setup(state({ type: 'race-setup' }))

    expect(root.querySelector('[data-car="green"]')).not.toBeNull()
    expect(root.querySelector('[data-action="mode-cycle"]')).not.toBeNull()
    expect(root.querySelector('[data-action="difficulty-hard"]')).toBeNull()
    expect(root.querySelector('[data-action="laps-increase"]')).not.toBeNull()
    const laps = root.querySelector<HTMLButtonElement>('[data-action="laps-increase"]')
    const modal = root.querySelector('.race-setup-modal')
    const canvas = root.querySelector('.race-flyover')
    laps?.focus()
    laps?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-preferences', preferences: { ...preferences, raceLaps: 3 },
    })
    update({ ...state({ type: 'race-setup' }), preferences: { ...preferences, raceLaps: 3 } })
    expect(root.querySelector('.race-setup-modal')).toBe(modal)
    expect(root.querySelector('[data-action="laps-increase"]')).toBe(laps)
    expect(root.querySelector('.race-flyover')).toBe(canvas)
    expect(laps?.disabled).toBe(false)
    update({ ...state({ type: 'race-setup' }), preferences: { ...preferences, raceLaps: 10 } })
    expect(laps?.disabled).toBe(true)
    root.querySelector<HTMLButtonElement>('[data-action="laps-decrease"]')?.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({
      type: 'set-preferences', preferences: { ...preferences, raceLaps: 9 },
    })
    root.querySelector<HTMLButtonElement>('[data-action="setup-options"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-options', returnTo: 'race-setup' })

    update(state({ type: 'options', returnTo: 'race-setup' }))
    expect(root.textContent).toContain('AI DIFFICULTY')
    expect(root.querySelector('[data-action="lighting-toggle"]')).toBeNull()
    expect(root.querySelector('[data-action="difficulty-hard"]')).not.toBeNull()
    expect(root.querySelector('[data-action="laps-increase"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[data-action="difficulty-hard"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-preferences', preferences: { ...preferences, difficulty: 'hard' },
    })
  })

  it('keeps one full-height Options shell while switching tab panels', () => {
    const { root, host } = setup(state({ type: 'options', returnTo: 'home' }))
    const card = root.querySelector('.options-modal .modal-card')
    const body = root.querySelector('.options-modal .modal-body')
    const footer = root.querySelector('.options-modal .modal-footer')
    const tabs = root.querySelector('.options-modal .options-tab-list')
    expect(tabs?.parentElement).toBe(card)
    expect(body?.contains(tabs ?? null)).toBe(false)
    const race = root.querySelector<HTMLButtonElement>('[data-action="options-tab-race"]')
    const controls = root.querySelector<HTMLButtonElement>('[data-action="options-tab-controls"]')
    const audio = root.querySelector<HTMLButtonElement>('[data-action="options-tab-audio"]')
    if (!card || !body || !footer || !race || !controls || !audio) {
      throw new Error('Missing Options modal tabs or shell')
    }

    race.click()
    expect(race.getAttribute('aria-selected')).toBe('true')
    controls.click()
    expect(controls.getAttribute('aria-selected')).toBe('true')
    expect(root.querySelector<HTMLElement>('#options-panel-race')?.hidden).toBe(true)
    expect(root.querySelector<HTMLElement>('#options-panel-controls')?.hidden).toBe(false)
    audio.click()
    expect(audio.getAttribute('aria-selected')).toBe('true')
    expect(root.querySelector<HTMLElement>('#options-panel-controls')?.hidden).toBe(true)

    expect(root.querySelector('.options-modal .modal-card')).toBe(card)
    expect(root.querySelector('.options-modal .modal-body')).toBe(body)
    expect(root.querySelector('.options-modal .modal-footer')).toBe(footer)
    host.destroy()
  })

  it('separates display feedback from audio and remembers each tab scroll position', () => {
    const { root, host } = setup(state({ type: 'options', returnTo: 'home' }))
    const body = root.querySelector<HTMLElement>('.options-modal .modal-body')
    const race = root.querySelector<HTMLElement>('#options-panel-race')
    const audio = root.querySelector<HTMLElement>('#options-panel-audio')
    const display = root.querySelector<HTMLElement>('#options-panel-display')
    const controls = root.querySelector<HTMLElement>('#options-panel-controls')
    if (!body || !race || !audio || !display || !controls) {
      throw new Error('Missing Options categories')
    }

    expect(race.textContent).toContain('AI DIFFICULTY')
    expect(race.textContent).not.toContain('Race settings')
    expect(audio.querySelector('input[aria-label="Music"]')).not.toBeNull()
    expect(audio.querySelector('input[aria-label="Sound Effects"]')).not.toBeNull()
    expect(audio.textContent).not.toContain('Haptics')
    expect(display.textContent).toContain('Haptics')
    expect(display.textContent).toContain('Dynamic zoom')
    expect(controls.textContent).toContain('Steering layout')

    root.querySelector<HTMLButtonElement>('[data-action="options-tab-audio"]')?.click()
    body.scrollTop = 123
    root.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
    expect(display.hidden).toBe(false)
    expect(audio.hidden).toBe(true)
    expect(body.scrollTop).toBe(0)
    body.scrollTop = 48
    root.querySelector<HTMLButtonElement>('[data-action="options-tab-audio"]')?.click()
    expect(body.scrollTop).toBe(123)
    root.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
    expect(body.scrollTop).toBe(48)
    host.destroy()
  })

  it('shows comfort settings but hides race settings during a paused race', () => {
    const { root } = setup({ ...state({ type: 'options', returnTo: 'race' }), mode: 'race', paused: true })
    expect(root.querySelector('input[type="range"][aria-label="Music"]')).not.toBeNull()
    expect(root.querySelector('input[type="range"][aria-label="Sound Effects"]')).not.toBeNull()
    expect(root.querySelector('[data-action="difficulty-hard"]')).toBeNull()
    expect(root.querySelector('[data-action="options-tab-race"]')).toBeNull()
    expect(root.querySelector('[data-action="laps-increase"]')).toBeNull()
    expect(root.querySelector('[data-action="pedalMode-manual"]')).not.toBeNull()
    expect(root.querySelector('[data-action="lighting-toggle"]')).toBeNull()
  })

  it('commits a music slider change independently of sound effects', () => {
    const { root, port } = setup(state({ type: 'options', returnTo: 'home' }))
    const music = root.querySelector<HTMLInputElement>('input[aria-label="Music"]')
    if (!music) throw new Error('Missing Music volume slider')

    music.value = '0'
    music.dispatchEvent(new Event('input', { bubbles: true }))
    expect(port.dispatch).not.toHaveBeenCalled()
    music.dispatchEvent(new Event('change', { bubbles: true }))

    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-preferences',
      preferences: { ...preferences, musicVolume: 0 },
    })
  })

  it('commits independent music and effects endpoints and restores them in a fresh Options modal', () => {
    const initial = state({ type: 'options', returnTo: 'home' })
    const { root, port, update, host } = setup(initial)
    const snapshot = vi.spyOn(port, 'snapshot')
    const render = (next: AppSnapshot) => {
      snapshot.mockReturnValue(next)
      update(next)
    }
    const slider = (name: string) => {
      const control = root.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)
      if (!control) throw new Error('Missing volume slider: ' + name)
      return control
    }
    const commit = (name: string, value: string) => {
      const control = slider(name)
      control.value = value
      control.dispatchEvent(new Event('input', { bubbles: true }))
      expect(control.getAttribute('aria-valuetext')).toBe(value + '%')
      control.dispatchEvent(new Event('change', { bubbles: true }))
    }
    try {
      root.querySelector<HTMLButtonElement>('[data-action="options-tab-audio"]')?.click()
      // A fresh profile uses the documented default, not the maximum slider value.
      expect(slider('Music').value).toBe('35')
      expect(slider('Sound Effects').value).toBe('100')
      commit('Music', '0')
      const muted = { ...preferences, musicVolume: 0 }
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-preferences', preferences: muted })
      render({ ...initial, preferences: muted })
      expect(slider('Sound Effects').value).toBe('100')
      commit('Sound Effects', '0')
      const silent = { ...muted, audioEnabled: false, soundEffectsVolume: 0 }
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-preferences', preferences: silent })
      render({ ...initial, preferences: silent })
      commit('Music', '100')
      const restored = { ...silent, musicVolume: 100 }
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-preferences', preferences: restored })
      render(state())
      render({ ...initial, preferences: restored })
      root.querySelector<HTMLButtonElement>('[data-action="options-tab-audio"]')?.click()
      expect(slider('Music').value).toBe('100')
      expect(slider('Sound Effects').value).toBe('0')
    } finally {
      host.destroy()
      snapshot.mockRestore()
      root.remove()
    }
  })

  it('retains the selected option focus and scroll position through a preferences update', () => {
    const initial = state({ type: 'options', returnTo: 'race-setup' })
    const { root, update, host } = setup(initial)
    root.querySelector<HTMLButtonElement>('[data-action="options-tab-controls"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="pedalMode-manual"]')?.focus()
    const body = root.querySelector<HTMLElement>('.modal-body')
    if (!body) throw new Error('Missing options body')
    body.scrollTop = 150

    update({ ...initial, preferences: { ...initial.preferences, pedalMode: 'manual' } })

    expect(document.activeElement?.getAttribute('data-action')).toBe('pedalMode-manual')
    expect(root.querySelector<HTMLElement>('.modal-body')?.scrollTop).toBe(150)
    update(state({ type: 'race-setup' }))
    expect(document.activeElement?.getAttribute('data-action')).toBe('setup-options')
    host.destroy()
  })

  it('restores focus after Escape closes an allowed dialog', () => {
    const { root, port, update } = setup()
    const options =
      root.querySelector<HTMLButtonElement>('[data-action="options"]')
    options?.focus()
    update(state({ type: 'options', returnTo: 'home' }))

    expect(root.querySelector('[role="dialog"]')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'close-overlay' })

    update(state())
    expect(document.activeElement?.getAttribute('data-action')).toBe(
      'options',
    )
  })
})

// System tracks are available to everyone and therefore have no share action.
it('hides share on built-in tracks but keeps it for player tracks', () => {
  const builtIn = { ...ready, id: asTrackId('system-starter-circuit'), origin: 'seeded' as const,
    creator: { id: 'trackforge-system', name: 'Track Forge' } }
  const own = { ...ready, id: asTrackId('my-track'), origin: 'local' as const,
    creator: { id: 'my-user-id-123', name: 'Me' } }
  const library = { ...state({ type: 'track-library', purpose: 'race' }),
    tracks: [builtIn, own], currentTrack: builtIn }
  const { root } = setup(library)
  expect(root.querySelector('[data-action="share-system-starter-circuit"]')).toBeNull()
  expect(root.querySelector('[data-action="delete-system-starter-circuit"]')).toBeNull()
  expect(root.querySelector('[data-action="share-my-track"]')).not.toBeNull()
  expect(root.textContent).toContain('Track Forge')
})

it('exposes only the unified Share action for personal tracks', () => {
  const seeded = {
    ...ready, id: asTrackId('system-starter-circuit'), origin: 'seeded' as const,
    creator: { id: 'trackforge-system', name: 'Track Forge' },
  }
  const personal = { ...ready, id: asTrackId('my-track'), origin: 'local' as const }
  const share = vi.fn()
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [seeded, personal],
  }, {
    share, importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
  }, new TrackGeometryService())
  expect(modal.querySelector('[data-action="share-system-starter-circuit"]')).toBeNull()
  expect(modal.querySelector('[data-action^="send-nearby-"]')).toBeNull()
  const menu = modal.querySelector<HTMLDetailsElement>('.track-card:has([data-action="share-my-track"]) .track-card-overflow')
  expect(menu).not.toBeNull()
  if (menu) menu.open = true
  modal.querySelector<HTMLButtonElement>('[data-action="share-my-track"]')?.click()
  expect(share).toHaveBeenCalledWith(personal)
  expect(menu?.open).toBe(false)
})

it('filters built-in circuits independently and opens Discover only from ordinary race selection', () => {
  const discover = vi.fn()
  const actions = {
    share: vi.fn(), discover, importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
  }
  const library = { ...state({ type: 'track-library', purpose: 'race' }), tracks: [ready] }
  const modal = createTrackLibraryModal(library, actions, new TrackGeometryService())
  modal.querySelector<HTMLButtonElement>('[data-action="library-discovery-toggle"]')?.click()
  modal.querySelector<HTMLButtonElement>('[data-action="library-filter-official"]')?.click()
  expect(captureTrackLibraryViewState(modal).scope).toBe('official')
  expect(modal.querySelector('[data-action="select-race-ready"]')).toBeNull()
  expect(modal.querySelector('[data-action^="select-race-official-"]')).not.toBeNull()
  modal.querySelector<HTMLButtonElement>('[data-action="library-discover"]')?.click()
  expect(discover).toHaveBeenCalledOnce()
  const edit = createTrackLibraryModal({ ...library, overlay: { type: 'track-library', purpose: 'edit' } }, actions, new TrackGeometryService())
  expect(edit.querySelector('[data-action="library-filter-official"]')).toBeNull()
  expect(edit.querySelector('[data-action="library-discover"]')).toBeNull()
})

it('exposes contextual publication without embedding marketplace browsing in the library', () => {
  const personal = { ...ready, origin: 'local' as const }
  const downloaded = { ...ready, id: asTrackId('downloaded'), origin: 'imported' as const }
  const publish = vi.fn()
  const actions = {
    share: vi.fn(), publish, importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
  }
  const library = { ...state({ type: 'track-library', purpose: 'edit' }), tracks: [personal, downloaded] }
  const edit = createTrackLibraryModal(library, actions, new TrackGeometryService())
  expect(edit.querySelector('[data-action="market-list"]')).toBeNull()
  expect(edit.querySelector('[data-action="publish-downloaded"]')).toBeNull()
  edit.querySelector<HTMLButtonElement>('[data-action="publish-ready"]')?.click()
  expect(publish).toHaveBeenCalledWith(personal)
})

it('guides owned raceable tracks toward testing or managing publication without changing the edit action', () => {
  const untested = { ...ready, id: asTrackId('untested'), origin: 'local' as const }
  const timed = { ...ready, id: asTrackId('timed'), origin: 'local' as const }
  const coded = { ...ready, id: asTrackId('coded'), origin: 'local' as const, shortCode: 'AB12C' }
  const shared = { ...ready, id: asTrackId('shared'), origin: 'imported' as const }
  const seeded = { ...ready, id: asTrackId('system-starter-circuit'), origin: 'seeded' as const }
  const publish = vi.fn()
  const selectForRace = vi.fn()
  const selectForEdit = vi.fn()
  const actions = {
    share: vi.fn(), publish, importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit, selectForRace, toggleFavorite: vi.fn(), delete: vi.fn(),
    ghostTime: (track: typeof ready) => track.id === timed.id ? 42 : undefined,
  }
  const tracks = [untested, timed, coded, incomplete, shared, seeded]
  const modal = createTrackLibraryModal({ ...state({ type: 'track-library', purpose: 'edit' }), tracks }, actions, new TrackGeometryService())
  expect(modal.querySelector('.modal-title')?.textContent).toBe('Creator workshop')
  const next = (id: string) => modal.querySelector<HTMLButtonElement>(`[data-action="creator-next-${id}"]`)
  expect(next('untested')?.textContent).toBe('Test race')
  next('untested')?.click()
  expect(selectForRace).toHaveBeenCalledWith(untested.id)
  expect(next('timed')?.textContent).toBe('Publish track')
  next('timed')?.click()
  expect(publish).toHaveBeenCalledWith(timed)
  expect(next('coded')?.textContent).toBe('Manage publication')
  next('coded')?.click()
  expect(publish).toHaveBeenCalledWith(coded)
  for (const track of [incomplete, shared, seeded]) expect(next(track.id)).toBeNull()
  modal.querySelector<HTMLButtonElement>('[data-action="select-edit-timed"]')?.click()
  expect(selectForEdit).toHaveBeenCalledWith(timed.id)
  const race = createTrackLibraryModal({ ...state({ type: 'track-library', purpose: 'race' }), tracks }, actions, new TrackGeometryService())
  expect(race.querySelector('.creator-next-action')).toBeNull()
})

it('searches verified short codes and filters own tracks by tags', () => {
  const tagged = { ...ready, id: asTrackId('coded-track'), origin: 'local' as const, shortCode: 'AB12C', tags: ['technical', 'bridges'] as const }
  const other = { ...ready, id: asTrackId('other-track'), origin: 'local' as const, name: 'Other route' }
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [tagged, other],
  }, {
    share: vi.fn(), importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(), setTags: vi.fn(),
  }, new TrackGeometryService())

  expect(modal.querySelector('.track-card-code')?.textContent).toBe('#AB12C')
  const disclosure = modal.querySelector<HTMLButtonElement>('[data-action="library-discovery-toggle"]')
  const filters = modal.querySelector<HTMLElement>('.track-library-discovery')
  if (!disclosure || !filters) throw new Error('Missing discovery filters')
  expect(filters.hidden).toBe(true)
  expect(disclosure.getAttribute('aria-expanded')).toBe('false')
  disclosure.click()
  expect(filters.hidden).toBe(false)
  expect(disclosure.getAttribute('aria-expanded')).toBe('true')
  modal.querySelector<HTMLButtonElement>('[data-action="library-tag-technical"]')?.click()
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  expect(modal.querySelector('[data-action="select-edit-coded-track"]')).not.toBeNull()
  disclosure.click()
  expect(filters.hidden).toBe(true)
  expect(disclosure.getAttribute('aria-label')).toBe('More filters (1 active)')
  expect(captureTrackLibraryViewState(modal)).toMatchObject({ filtersOpen: false, tags: ['technical'] })
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  disclosure.click()
  expect(captureTrackLibraryViewState(modal).filtersOpen).toBe(true)
  modal.querySelector<HTMLButtonElement>('[data-action="library-tag-technical"]')?.click()
  expect(disclosure.getAttribute('aria-label')).toBe('More filters')
  const search = modal.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
  if (!search) throw new Error('Missing library search')
  search.value = '#ab12c'
  search.dispatchEvent(new Event('input'))
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  expect(modal.querySelector('[data-action="select-edit-coded-track"]')).not.toBeNull()
})

it('stages at most three tag edits and saves them in one action', () => {
  const setTags = vi.fn()
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [{ ...ready, origin: 'local' as const }],
  }, {
    share: vi.fn(), importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(), setTags,
  }, new TrackGeometryService())
  modal.querySelector<HTMLElement>('.track-card-overflow summary')?.click()
  for (const tag of ['technical', 'bridges', 'jumps', 'drifting']) {
    modal.querySelector<HTMLButtonElement>(`[data-action="tag-ready-${tag}"]`)?.click()
  }
  expect(modal.querySelector<HTMLButtonElement>('[data-action="tag-ready-drifting"]')?.disabled).toBe(true)
  expect(setTags).not.toHaveBeenCalled()
  modal.querySelector<HTMLButtonElement>('[data-action="save-tags-ready"]')?.click()
  expect(setTags).toHaveBeenCalledWith(ready.id, ['technical', 'bridges', 'jumps'])
})

it('renders 1,000 tracks in bounded pages and resets the page when search changes', () => {
  const tracks = Array.from({ length: 1_000 }, (_, index) => ({
    ...ready,
    id: asTrackId(`library-${index}`),
    name: `Circuit ${index}`,
    updatedAt: index,
  }))
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks,
  }, {
    share: vi.fn(), importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
  }, new TrackGeometryService())

  expect(modal.querySelectorAll('.track-card')).toHaveLength(32)
  expect(modal.querySelector('.track-library-count')?.textContent).toContain('of 1000')
  modal.querySelector<HTMLButtonElement>('[data-action="library-page-next"]')?.click()
  expect(modal.querySelectorAll('.track-card')).toHaveLength(32)
  expect(modal.querySelector('.track-library-page-label')?.textContent).toBe('2 / 32')
  expect(modal.querySelector('.track-card-name')?.textContent).toContain('Circuit 967')

  const toggle = modal.querySelector<HTMLButtonElement>('[data-action="library-search-toggle"]')
  toggle?.click()
  const search = modal.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
  if (!search) throw new Error('Missing library search')
  search.value = 'Circuit 2'
  search.dispatchEvent(new Event('input'))
  expect(modal.querySelector('.track-library-page-label')?.textContent).toBe('1 / 4')
  expect(modal.querySelectorAll('.track-card').length).toBeLessThanOrEqual(32)
})

it('captures discovery filters and restores the selected page', () => {
  const tracks = Array.from({ length: 40 }, (_, index) => ({
    ...ready, id: asTrackId(`view-${index}`), tags: ['technical'] as const,
  }))
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks,
  }, {
    share: vi.fn(), importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
  }, new TrackGeometryService(), { searchQuery: '', filter: 'all', scope: 'all', environment: 'grass', ghostDuration: 'all', tags: ['technical'], page: 1 })

  const captured = captureTrackLibraryViewState(modal)
  expect(captured).toMatchObject({ environment: 'grass', ghostDuration: 'all', tags: ['technical'], page: 1 })
  expect(modal.querySelector('.track-library-page-label')?.textContent).toBe('2 / 2')
})
