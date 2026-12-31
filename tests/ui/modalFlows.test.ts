// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { ZoneCell } from '@/domain/track/sceneryZones'
import type { Preferences } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { captureTrackLibraryViewState, createTrackLibraryModal, type TrackLibraryActions } from '@/ui/modals/trackLibraryModal'
import {
  DomUiHost,
  type UiControllerPort,
} from '@/ui/uiHost'
import { createUiRuntime } from './uiRuntime'
import { clampDetachedScrollTopForTest } from './domScrollBehavior'

vi.mock('@/presentation/environments/zoneStamps', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/zoneStamps')>(),
  zoneThumbnail: () => document.createElement('canvas'),
}))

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

function libraryActions(overrides: Partial<TrackLibraryActions> = {}) {
  return {
    share: vi.fn(), importFile: vi.fn(), close: vi.fn(), create: vi.fn(),
    selectForEdit: vi.fn(), selectForRace: vi.fn(), toggleFavorite: vi.fn(), delete: vi.fn(),
    ...overrides,
  }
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
  it('lets the owner clear saved tags from the editor menu without a rename', () => {
    const { root, port, host } = setup({
      ...state({ type: 'editor-menu' }), mode: 'editor', currentTrack: { ...ready, tags: ['technical'] },
    })
    root.querySelector<HTMLElement>('.editor-track-tags summary')?.click()
    const tag = root.querySelector<HTMLButtonElement>('[data-action="tag-ready-technical"]')
    expect(tag?.getAttribute('aria-pressed')).toBe('true')
    tag?.click()
    expect(tag?.getAttribute('aria-pressed')).toBe('false')
    root.querySelector<HTMLButtonElement>('[data-action="save-tags-ready"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-track-tags', id: ready.id, tags: [] })
    host.destroy()
  })

  it('does not expose test-drive controls in Race Setup', () => {
    const ordinary = state({ type: 'race-setup' })
    const { root, update, host } = setup(ordinary)
    try {
      update({ ...ordinary, cupPracticeAllowed: true })
      expect(root.textContent).not.toContain('Admin Feature Lab')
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

  it('commits one selected district density update on release within the active layer', () => {
    const initial = state()
    const city: ZoneCell = { x: 1, y: 1, kind: 'city-old-town', density: 80, seed: 7 }
    const adjacent = { ...city, x: 2, density: 50 }
    const separate = { ...city, x: 4 }
    const meadow: ZoneCell = { ...city, kind: 'forest' }
    const { root, port, host } = setup({
      ...initial, mode: 'editor',
      editor: { ...initial.editor, environmentId: 'cityscape', sceneryZones: [meadow], cityscapeAppearance: { sceneryZones: [city, adjacent, separate] } },
      editorUi: { ...initial.editorUi, tool: 'zone', zoneEditMode: true, selectedZone: { x: 1, y: 1 } },
    })
    try {
      const density = root.querySelector<HTMLInputElement>('[data-action="zone-density"]')
      if (!density) throw new Error('Missing district density slider')
      density.value = '41'
      density.dispatchEvent(new Event('input'))
      expect(port.dispatch).not.toHaveBeenCalled()
      density.dispatchEvent(new Event('change'))
      expect(port.dispatch).toHaveBeenCalledExactlyOnceWith({
        type: 'editor', command: { type: 'set-scenery-zones', zones: [{ ...city, density: 41 }, { ...adjacent, density: 41 }, separate] },
      })
    } finally {
      host.destroy()
    }
  })

  it('chooses the track environment and shows its scenery in the editor', () => {
    const initial: AppSnapshot = { ...state({ type: 'editor-menu' }), mode: 'editor' }
    const { root, port, update, host } = setup(initial)
    const environment = root.querySelector<HTMLSelectElement>('[data-action="menu-environment"]')
    if (!environment) throw new Error('Missing environment selector')
    expect([...environment.options].map(option => option.textContent)).toEqual(['Grass', 'Cityscape', 'Desert', "Kids' Room"])
    expect(environment.value).toBe('grass')
    expect(root.querySelector('.editor-menu-environment-note')?.textContent).toContain('Switch back to restore them.')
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

  it('routes a selected ready track from the library through the host', () => {
    const { root, port, host } = setup(state({ type: 'track-library', purpose: 'race' }))
    try {
      root.querySelector<HTMLButtonElement>('[data-action="select-race-ready"]')?.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-track-for-race', id: ready.id })
    } finally { host.destroy() }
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

  it('opens the same track review from View and the editor menu and cancels work on close', () => {
    const initial: AppSnapshot = { ...state({ type: 'editor-menu' }), mode: 'editor' }
    const { root, port, host, update } = setup(initial)
    const controls = root.querySelectorAll<HTMLButtonElement>('[data-action="editor-review"]')
    expect(controls).toHaveLength(2)
    for (const control of controls) control.click()
    expect(port.dispatch).toHaveBeenCalledTimes(2)
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-editor-menu', section: 'review' })
    update({ ...initial, overlay: { type: 'editor-menu', section: 'review' } })
    expect(root.querySelector('[role="dialog"][aria-label="Track review"]')).not.toBeNull()
    update({ ...initial, overlay: { type: 'none' } })
    expect(root.querySelector('.review-preview')).toBeNull()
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
    menu?.querySelector<HTMLButtonElement>('[data-action="menu-race"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'race-current-track' })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'start-race' })
    host.destroy()
  })

  it('shows Save As and view controls for a shared original', () => {
    const { root, port, host } = setup({
      ...state({ type: 'editor-menu' }),
      mode: 'editor', currentTrack: { ...ready, origin: 'imported' },
    })
    expect(root.querySelector('.status-pill')?.textContent).toContain('read-only')
    for (const action of ['save-track', 'clear-track', 'menu-save', 'menu-rename', 'menu-environment', 'undo', 'expand-track', 'editor-review']) {
      expect(root.querySelector(`[data-action="${action}"]`)).toBeNull()
    }
    expect(root.querySelector('[data-action="zoom-in"]')).not.toBeNull()
    expect(root.querySelector('[data-action="save-as-track"]')?.getAttribute('aria-label')).toBe('Save as new track')
    root.querySelector<HTMLButtonElement>('[data-action="menu-save-as"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-name', purpose: 'save-as' })
    host.destroy()
  })

  it('filters the library by favorites and circuit or creator name', () => {
    const favoriteState = {
      ...state({ type: 'track-library', purpose: 'edit' }),
      tracks: [{ ...ready, creator: { id: 'creator-alex', name: 'Alex' } }, incomplete],
      preferences: { ...preferences, favoriteTrackIds: [ready.id] },
    }
    const { root } = setup(favoriteState)
    expect(root.querySelector('.track-card')?.querySelector('[data-action="select-edit-ready"]')).not.toBeNull()
    expect(root.querySelector('.track-card .track-environment-dot')?.getAttribute('title')).toBe('Grass')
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
    expect(root.querySelector('.track-list .empty-state')?.textContent).toBe('No tracks match these filters.')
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
      if (!control) throw new Error(`Missing control: ${action}`)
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
      expect(add?.getAttribute('aria-label')).toBe(`Add ${track.name} to favorites`)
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
      expect(remove?.getAttribute('aria-label')).toBe(`Remove ${track.name} from favorites`)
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
    const downloaded = { ...ready, id: asTrackId('downloaded-track'), name: 'Downloaded Circuit', origin: 'imported' as const, tags: ['technical', 'jumps'] as const, shortCode: 'AB12C' }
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
    const metadata = root.querySelector<HTMLDetailsElement>('.track-card-metadata')
    expect(metadata?.open).toBe(false)
    expect(metadata?.querySelector('summary')?.textContent).toBe('Track details')
    expect(metadata?.querySelector('.track-card-tags')?.textContent).toContain('Technical')
    expect(metadata?.querySelector('.track-card-code')?.textContent).toBe('#AB12C')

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
    root.querySelector<HTMLButtonElement>('[data-action="laps-increase"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-preferences', preferences: { ...preferences, car: 'red', raceLaps: 3 } })
    root.querySelector<HTMLButtonElement>('[data-action="setup-options"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-options', returnTo: 'race-setup' })
    update({ ...initial, overlay: { type: 'options', returnTo: 'race-setup' } })
    expect(root.querySelector('canvas.race-flyover')).toBeNull()
    host.destroy()
  })

  it('chooses a route before starting a regular draft', () => {
    const { root, port, update, host } = setup(state({ type: 'track-library', purpose: 'edit' }))

    root.querySelector<HTMLButtonElement>('[data-action="new-track"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-track-name', purpose: 'create' })
    update(state({ type: 'track-name', purpose: 'create', returnTo: { type: 'track-library', purpose: 'edit' } }))
    root.querySelector<HTMLButtonElement>('[data-action="kind-point-to-point"]')?.click()
    expect(root.querySelector('[data-action="kind-coin-rush"]')).toBeNull()
    root.querySelector<HTMLButtonElement>('[data-action="create-draft"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'start-track-draft', routeKind: 'point-to-point' })
    host.destroy()
  })

  it('names and tags a track on first save', () => {
    const { root, port, update, host } = setup(state({ type: 'track-library', purpose: 'edit' }))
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
    expect(root.querySelector<HTMLButtonElement>('[data-action="first-save-tag-high-speed"]')?.disabled).toBe(true)
    root.querySelector<HTMLButtonElement>('[data-action="save-name"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'save-new-track',
      name: 'Coastal Run',
      tags: ['technical', 'jumps', 'bridges'],
    })
    host.destroy()
  })

  it('confirms deletion of a saved track through the library', () => {
    const { root, port, update, host } = setup(state({ type: 'track-library', purpose: 'edit' }))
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
    host.destroy()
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
      if (!control) throw new Error(`Missing volume slider: ${name}`)
      return control
    }
    const commit = (name: string, value: string) => {
      const control = slider(name)
      control.value = value
      const callsBeforeInput = vi.mocked(port.dispatch).mock.calls.length
      control.dispatchEvent(new Event('input', { bubbles: true }))
      expect(port.dispatch).toHaveBeenCalledTimes(callsBeforeInput)
      expect(control.getAttribute('aria-valuetext')).toBe(`${value}%`)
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

  it('shows and changes the saved ghost visibility in Display options', () => {
    const initial = state({ type: 'options', returnTo: 'home' })
    const { root, port, update, host } = setup(initial)
    try {
      root.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
      const toggle = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-show-ghost"]')
      expect(toggle()?.getAttribute('aria-label')).toBe('Show ghost')
      expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
      toggle()?.click()
      const saved = { ...preferences, showGhost: false }
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-preferences', preferences: saved })
      update({ ...initial, preferences: saved })
      expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
      toggle()?.click()
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-preferences', preferences: { ...saved, showGhost: true } })
    } finally {
      host.destroy()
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

it('routes race picker actions to the library callbacks and blocks unfinished or nearby actions', () => {
  const actions = libraryActions()
  const geometry = new TrackGeometryService()
  const picker = createTrackLibraryModal(state({ type: 'track-library', purpose: 'race' }), actions, geometry)
  const button = (action: string) => {
    const control = picker.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    if (!control) throw new Error(`Missing track action: ${action}`)
    return control
  }
  expect(button('select-race-ready').getAttribute('aria-label')).toBe('Race Starter Circuit')
  expect(button('select-race-incomplete').disabled).toBe(true)
  expect(picker.textContent).toContain('INCOMPLETE · Add checkpoints')
  expect(picker.textContent).not.toContain('01:02.345')
  button('select-race-incomplete').click()
  expect(actions.selectForRace).not.toHaveBeenCalled()
  button('select-race-ready').click()
  expect(actions.selectForRace).toHaveBeenCalledExactlyOnceWith(ready.id)
  for (const [action, callback, value] of [
    ['edit-incomplete', actions.selectForEdit, incomplete.id],
    ['share-ready', actions.share, ready],
    ['delete-ready', actions.delete, ready],
  ] as const) {
    const control = button(action)
    const menu = control.closest<HTMLDetailsElement>('details.track-card-overflow')
    if (!menu) throw new Error('Missing track overflow')
    menu.open = true
    control.click()
    expect(menu.open).toBe(false)
    expect(callback).toHaveBeenCalledExactlyOnceWith(value)
  }
  expect(picker.querySelectorAll('[data-action^="delete-"]')).toHaveLength(2)
  const nearby = createTrackLibraryModal(state({ type: 'track-library', purpose: 'nearby' }), actions, geometry)
  expect(nearby.querySelector('[data-action^="delete-"], [data-action^="share-"]')).toBeNull()
})

it('keeps a circuit with only a start-line checkpoint editable and marks it incomplete for racing', () => {
  const track = { ...ready, start: { ratio: 0.5, reversed: false }, recoveryCheckpoints: [0.5] }
  const actions = libraryActions()
  const geometry = new TrackGeometryService()
  const library = { ...state({ type: 'track-library', purpose: 'race' }), tracks: [track] }
  const picker = createTrackLibraryModal(library, actions, geometry)
  expect(picker.querySelector<HTMLButtonElement>('[data-action="select-race-ready"]')?.disabled).toBe(true)
  expect(picker.querySelector('#track-status-ready')?.textContent).toContain('INCOMPLETE')

  const workshop = createTrackLibraryModal({ ...library, overlay: { type: 'track-library', purpose: 'edit' } }, actions, geometry)
  workshop.querySelector<HTMLButtonElement>('[data-action="select-edit-ready"]')?.click()
  expect(actions.selectForEdit).toHaveBeenCalledExactlyOnceWith(track.id)
})

it('keeps workshop actions independent and shared originals read-only', () => {
  const shared = { ...ready, id: asTrackId('shared-track'), origin: 'imported' as const }
  const actions = libraryActions({ publish: vi.fn() })
  const workshop = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [ready, incomplete, shared],
  }, actions, new TrackGeometryService())
  const menus = [...workshop.querySelectorAll<HTMLDetailsElement>('.track-card-overflow')]
  const [first, second] = menus
  if (!first || !second) throw new Error('Expected track action menus')
  first.querySelector('summary')?.click()
  second.querySelector('summary')?.click()
  expect(first.open).toBe(false)
  expect(second.open).toBe(true)
  workshop.querySelector<HTMLButtonElement>('[data-action="publish-incomplete"]')?.click()
  expect(actions.publish).toHaveBeenCalledExactlyOnceWith(incomplete)
  workshop.querySelector<HTMLButtonElement>('[data-action="favorite-incomplete"]')?.click()
  expect(actions.toggleFavorite).toHaveBeenCalledExactlyOnceWith(incomplete.id)
  expect(actions.selectForEdit).not.toHaveBeenCalled()
  const view = workshop.querySelector<HTMLButtonElement>('[data-action="select-edit-shared-track"]')
  expect(view?.getAttribute('aria-label')).toBe('View Starter Circuit')
  expect(workshop.textContent).toContain('Shared original · read-only')
  expect(workshop.querySelector('[data-action="publish-shared-track"]')).toBeNull()
  view?.click()
  expect(actions.selectForEdit).toHaveBeenCalledExactlyOnceWith(shared.id)
})

it('offers Nearby track receiving beside Import only in the editable library', () => {
  const receiveNearby = vi.fn()
  const actions = libraryActions({ receiveNearby })
  const workshop = createTrackLibraryModal(state({ type: 'track-library', purpose: 'edit' }), actions, new TrackGeometryService())
  const receive = workshop.querySelector<HTMLButtonElement>('[data-action="nearby-receive-track"]')
  expect(receive?.textContent).toBe('RECEIVE NEARBY')
  expect(receive?.previousElementSibling?.getAttribute('data-action')).toBe('import-track-file')
  receive?.click()
  expect(receiveNearby).toHaveBeenCalledOnce()

  const picker = createTrackLibraryModal(state({ type: 'track-library', purpose: 'race' }), actions, new TrackGeometryService())
  expect(picker.querySelector('[data-action="nearby-receive-track"]')).toBeNull()
})

// System tracks are available to everyone and therefore have no share action.
it('exposes only the unified Share action for personal tracks', () => {
  const seeded = {
    ...ready, id: asTrackId('system-starter-circuit'), origin: 'seeded' as const,
    creator: { id: 'trackforge-system', name: 'Track Forge' },
  }
  const personal = { ...ready, id: asTrackId('my-track'), origin: 'local' as const }
  const share = vi.fn()
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [seeded, personal],
  }, libraryActions({ share }), new TrackGeometryService())
  expect(modal.querySelector('[data-action="share-system-starter-circuit"]')).toBeNull()
  expect(modal.querySelector('[data-action="delete-system-starter-circuit"]')).toBeNull()
  expect(modal.querySelector('[data-action="select-edit-system-starter-circuit"] .track-card-creator')?.textContent).toContain('Wheeligans')
  expect(modal.querySelector('[data-action^="send-nearby-"]')).toBeNull()
  const menu = modal.querySelector<HTMLDetailsElement>('.track-card:has([data-action="share-my-track"]) .track-card-overflow')
  expect(menu).not.toBeNull()
  if (menu) menu.open = true
  modal.querySelector<HTMLButtonElement>('[data-action="share-my-track"]')?.click()
  expect(share).toHaveBeenCalledWith(personal)
  expect(menu?.open).toBe(false)
})

it('searches the current system credit while keeping the designer of a featured course', () => {
  const builtIn = { ...ready, id: asTrackId('official-starter'), origin: 'seeded' as const,
    creator: { id: 'trackforge-system', name: 'Track Forge' } }
  const featured = { ...builtIn, id: asTrackId('official-featured'), creator: { id: 'creator-alex', name: 'Alex' } }
  const modal = createTrackLibraryModal({
    ...state({ type: 'track-library', purpose: 'edit' }), tracks: [builtIn, featured],
  }, libraryActions(), new TrackGeometryService())
  expect(modal.querySelector('[data-action="select-edit-official-featured"] .track-card-creator')?.textContent).toContain('Alex')
  const search = modal.querySelector<HTMLInputElement>('[aria-label="Search tracks"]')
  if (!search) throw new Error('Missing track search')
  search.value = 'wheeligans'
  search.dispatchEvent(new Event('input'))
  expect(modal.querySelectorAll('.track-card')).toHaveLength(1)
  expect(modal.querySelector('.track-card-creator')?.textContent).toContain('Wheeligans')
  expect(builtIn.creator.name).toBe('Track Forge')
})

it('filters built-in circuits independently and opens Discover only from ordinary race selection', () => {
  const discover = vi.fn()
  const actions = libraryActions({ discover })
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
  const actions = libraryActions({ publish })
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
  const actions = libraryActions({ publish, selectForEdit, selectForRace, ghostTime: (track: typeof ready) => track.id === timed.id ? 42 : undefined })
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
  }, libraryActions({ setTags: vi.fn() }), new TrackGeometryService())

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
  }, libraryActions({ setTags }), new TrackGeometryService())
  modal.querySelector<HTMLElement>('.track-card-overflow summary')?.click()
  for (const tag of ['technical', 'bridges', 'jumps', 'high-speed']) {
    modal.querySelector<HTMLButtonElement>(`[data-action="tag-ready-${tag}"]`)?.click()
  }
  expect(modal.querySelector<HTMLButtonElement>('[data-action="tag-ready-high-speed"]')?.disabled).toBe(true)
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
  }, libraryActions(), new TrackGeometryService())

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
  }, libraryActions(), new TrackGeometryService(), { searchQuery: '', filter: 'all', scope: 'all', environment: 'grass', ghostDuration: 'all', tags: ['technical'], page: 1 })

  const captured = captureTrackLibraryViewState(modal)
  expect(captured).toMatchObject({ environment: 'grass', ghostDuration: 'all', tags: ['technical'], page: 1 })
  expect(modal.querySelector('.track-library-page-label')?.textContent).toBe('2 / 2')
})

it('returns from portrait Workshop actions to the same library scroll position before leaving', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  try {
    const close = vi.fn()
    const modal = createTrackLibraryModal(
      state({ type: 'track-library', purpose: 'edit' }),
      libraryActions({ close, setTags: vi.fn() }), new TrackGeometryService(),
    )
    const body = modal.querySelector<HTMLElement>('.modal-body')
    const menu = modal.querySelector<HTMLDetailsElement>('.track-card-overflow')
    const back = modal.querySelector<HTMLButtonElement>('.modal-back')
    if (!body || !menu || !back) throw new Error('Missing Workshop controls')
    body.scrollTop = 125
    menu.querySelector('summary')?.click()
    expect(menu.open).toBe(true)
    expect(body.scrollTop).toBe(0)
    back.click()
    expect(menu.open).toBe(false)
    expect(body.scrollTop).toBe(125)
    expect(close).not.toHaveBeenCalled()
    back.click()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
