import { createTrackSearch } from '@/ui/components/trackSearch'
import { createTagButtons } from '@/ui/components/trackTags'
import type { AppSnapshot } from '@/application/appState'
import { isTrackTag, MAX_TRACK_TAGS, type TrackTagId } from '@/domain/track/trackDiscovery'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { iconAction } from '@/ui/components/trackActionButton'
import { ENVIRONMENT_NAMES } from '@/ui/components/trackSummary'
import { button, createUiSurface, element, labelGroup, setChoiceActive } from '@/ui/dom'

type Discipline = 'all' | 'race' | 'drift'
export type LibraryScope = 'practice' | 'published' | 'all' | 'official' | 'mine' | 'downloaded'

export interface TrackLibraryViewState {
  readonly searchQuery: string
  readonly searchOpen?: boolean
  readonly filtersOpen?: boolean
  readonly filter: 'all' | 'favorites'
  readonly discipline?: Discipline
  readonly scope?: LibraryScope
  readonly scrollTop?: number
  readonly environment?: string
  readonly ghostDuration?: 'all' | 'short' | 'medium' | 'long'
  readonly tags?: readonly TrackTagId[]
  readonly page?: number
}

interface MutableLibraryView {
  discipline: Discipline
  filter: 'all' | 'favorites'
  scope: LibraryScope
  environment: string
  ghostDuration: 'all' | 'short' | 'medium' | 'long'
  tags: Set<TrackTagId>
  page: number
}

const views = new WeakMap<HTMLElement, () => TrackLibraryViewState>()

export function captureTrackLibraryViewState(modal: HTMLElement): TrackLibraryViewState {
  const toolbar = modal.querySelector<HTMLElement>('.track-library-toolbar')
  const read = toolbar && views.get(toolbar)
  if (!read) throw new Error('Missing track library controls')
  return { ...read(), scrollTop: modal.querySelector<HTMLElement>('.modal-body')?.scrollTop ?? 0 }
}

function initialLibraryScope(state: AppSnapshot, initial: TrackLibraryViewState | undefined): LibraryScope {
  const scope = initial?.scope ?? 'all'
  if (scope === 'published' && !(state.playgroundAuthor && state.overlay.type === 'track-library' && state.overlay.purpose === 'edit')) return 'all'
  return scope === 'official' && state.overlay.type === 'track-library' && state.overlay.purpose === 'edit' ? 'all' : scope
}

function initialLibraryView(state: AppSnapshot, initial: TrackLibraryViewState | undefined, drift: boolean): MutableLibraryView {
  const { discipline, environment, filter, ghostDuration, tags, page } = initial ?? {}
  return {
    discipline: drift ? discipline ?? 'all' : 'all',
    filter: filter ?? 'all',
    scope: initialLibraryScope(state, initial),
    environment: environment ?? 'all',
    ghostDuration: ghostDuration ?? 'all',
    tags: new Set<TrackTagId>((tags ?? []).filter(isTrackTag).slice(0, MAX_TRACK_TAGS)),
    page: page ?? 0,
  }
}

function createLibrarySearch(view: MutableLibraryView, initial: TrackLibraryViewState | undefined, onChange: () => void) {
  const apply = () => { view.page = 0; onChange() }
  const query = initial?.searchQuery ?? ''
  const { search, toggle: searchToggle } = createTrackSearch({
    source: 'library', query, open: initial?.searchOpen || Boolean(query),
  }, apply)
  search.addEventListener('input', apply)
  return { search, searchToggle }
}

function clearIncompatible(view: MutableLibraryView) {
  if (view.discipline !== 'drift' && view.scope === 'practice') view.scope = 'all'
  if (view.discipline !== 'all' && view.scope === 'published') view.scope = 'all'
  if (view.discipline === 'drift') {
    if (view.scope === 'official') view.scope = 'all'
    view.ghostDuration = 'all'
  }
}

const sources = { mine: 'My tracks', downloaded: 'Downloaded', official: 'Official', published: 'Published', practice: 'Practice' }
type Source = keyof typeof sources

function sourceButton(view: MutableLibraryView, key: Source, change: () => void) {
  return button(sources[key], `library-filter-${key}`, () => {
    view.scope = view.scope === key ? 'all' : key
    if (key === 'published') view.filter = 'all'
    change()
  }, 'track-library-filter-button')
}

function modeControls(view: MutableLibraryView, drift: boolean, change: () => void) {
  const modes = labelGroup(element('div', 'track-library-filter'), drift ? 'Track type' : 'Track source')
  const active = new Map<HTMLButtonElement, () => boolean>()
  const all = button('All', 'library-filter-all', () => {
    view.discipline = 'all'
    view.scope = 'all'
    view.filter = 'all'
    change()
  }, 'track-library-filter-button')
  all.setAttribute('aria-label', 'All tracks')
  modes.append(all)
  active.set(all, () => view.discipline === 'all' && (drift || view.scope === 'all'))
  if (drift) {
    for (const key of ['race', 'drift'] as const) {
      const control = button(key === 'race' ? 'Races' : 'Drift', `library-mode-${key}`, () => {
        view.discipline = key
        clearIncompatible(view)
        change()
      }, 'track-library-filter-button')
      control.prepend(createRaceIcon(key === 'race' ? 'classic' : 'drift', 'library-mode-icon'))
      modes.append(control)
      active.set(control, () => view.discipline === key)
    }
  } else {
    for (const key of ['mine', 'downloaded'] as const) {
      const control = sourceButton(view, key, change)
      modes.append(control)
      active.set(control, () => view.scope === key)
    }
  }
  return { modes, sync: () => active.forEach((selected, control) => { setChoiceActive(control, selected()) }) }
}

function visibleSource(key: Source, discipline: Discipline) {
  if (key === 'mine' || key === 'downloaded') return true
  if (key === 'practice') return discipline === 'drift'
  if (key === 'published') return discipline === 'all'
  return discipline !== 'drift'
}

function sourceControls(view: MutableLibraryView, state: AppSnapshot, drift: boolean, change: () => void) {
  const row = labelGroup(element('div', 'track-library-sources'), 'Track source')
  const buttons = new Map<Source, HTMLButtonElement>()
  const add = (key: Source) => {
    const control = sourceButton(view, key, change)
    buttons.set(key, control)
    row.append(control)
  }
  if (drift) {
    add('mine')
    add('downloaded')
    add('practice')
  }
  if (state.overlay.type === 'track-library') {
    if (state.overlay.purpose === 'race') add('official')
    if (state.overlay.purpose === 'edit' && state.playgroundAuthor) add('published')
  }
  function sync() {
    for (const [key, control] of buttons) {
      control.hidden = !visibleSource(key, view.discipline)
      setChoiceActive(control, view.scope === key)
    }
    row.hidden = !row.querySelector('button:not([hidden])')
  }
  return { row, sync }
}

function createTags(view: MutableLibraryView, change: () => void) {
  const row = labelGroup(element('div', 'track-library-tags'), 'Filter by tags')
  const sync = createTagButtons(row, view.tags, { prefix: 'library-tag', className: 'track-library-tag-filter', change })
  return { row, sync }
}

function pickers(view: MutableLibraryView, environments: ReadonlySet<TrackEnvironmentId>, change: () => void) {
  const environment = element('select', 'track-library-environment')
  environment.setAttribute('aria-label', 'Filter by environment')
  environment.add(new Option('All environments', 'all'))
  for (const id of environments) environment.add(new Option(ENVIRONMENT_NAMES[id], id))
  if (![...environments].some(id => id === view.environment)) view.environment = 'all'
  environment.addEventListener('change', () => { view.environment = environment.value; change() })
  const duration = element('select', 'track-library-ghost-duration')
  duration.setAttribute('aria-label', 'Filter by ghost duration')
  const lengths = ['all', 'short', 'medium', 'long'] as const
  const labels = { all: 'Any ghost', short: 'Under 60 s', medium: '60–180 s', long: 'Over 180 s' }
  for (const value of lengths) duration.add(new Option(labels[value], value))
  duration.addEventListener('change', () => {
    view.ghostDuration = lengths.find(value => value === duration.value) ?? 'all'
    change()
  })
  return { environment, duration }
}

function discoveryControls(state: AppSnapshot, view: MutableLibraryView, drift: boolean,
  environments: ReadonlySet<TrackEnvironmentId>, change: () => void) {
  const discovery = element('div', 'track-library-discovery')
  discovery.id = 'track-library-discovery'
  const toggle = iconAction('More filters', 'filter', 'library-discovery-toggle', () => {
    discovery.hidden = !discovery.hidden
    sync()
  }, 'track-library-search-toggle track-library-discovery-toggle')
  toggle.setAttribute('aria-controls', discovery.id)
  const reset = button('Reset', 'library-reset-filters', () => {
    view.filter = 'all'
    view.environment = 'all'
    view.scope = 'all'
    view.ghostDuration = 'all'
    view.tags.clear()
    change()
  }, 'track-library-filter-button library-reset')
  const sources = sourceControls(view, state, drift, change)
  const tags = createTags(view, change)
  const { environment, duration } = pickers(view, environments, change)
  const tagLabel = element('strong', 'library-filter-heading', 'Race tags')
  const heading = element('div', 'library-discovery-heading')
  heading.append(element('strong', 'library-filter-heading', 'Filters'), reset)
  discovery.append(heading, sources.row, environment, duration, tagLabel, tags.row)
  function sync() {
    const active = Number(view.scope !== 'all') + Number(view.environment !== 'all') + Number(view.ghostDuration !== 'all') + view.tags.size
    toggle.setAttribute('aria-expanded', String(!discovery.hidden))
    toggle.title = active ? `More filters (${active} active)` : 'More filters'
    toggle.setAttribute('aria-label', toggle.title)
    toggle.classList.toggle('active', active > 0)
    toggle.dataset.count = String(active)
    reset.disabled = !active && view.filter === 'all'
    environment.value = view.environment
    duration.value = view.ghostDuration
    duration.hidden = view.discipline === 'drift'
    sources.sync()
    tags.sync()
  }
  return { discovery, toggle, sync }
}

function pageControls(view: MutableLibraryView, onChange: () => void) {
  const pager = element('nav', 'track-library-pager')
  pager.setAttribute('aria-label', 'Track pages')
  const previousPage = button('Previous', 'library-page-previous', () => { view.page = Math.max(0, view.page - 1); onChange() })
  const pageLabel = element('span', 'track-library-page-label')
  const nextPage = button('Next', 'library-page-next', () => { view.page += 1; onChange() })
  pager.append(previousPage, pageLabel, nextPage)
  return { pager, previousPage, nextPage, pageLabel }
}

export function createTrackLibraryControls(state: AppSnapshot, initial: TrackLibraryViewState | undefined,
  options: { drift: boolean; environments: ReadonlySet<TrackEnvironmentId> }, onChange: () => void) {
  const toolbar = createUiSurface('div', 'track-library-toolbar')
  const view = initialLibraryView(state, initial, options.drift)
  clearIncompatible(view)
  const { search, searchToggle } = createLibrarySearch(view, initial, onChange)
  const count = element('p', 'track-library-count')
  const modes = modeControls(view, options.drift, change)
  const filters = discoveryControls(state, view, options.drift, options.environments, change)
  const { discovery } = filters
  discovery.hidden = !initial?.filtersOpen
  const favorites = iconAction('Favorites', 'favorite', 'library-filter-favorites', () => {
    view.filter = view.filter === 'favorites' ? 'all' : 'favorites'
    change()
  }, 'track-library-search-toggle library-favorites')
  function sync() {
    modes.sync()
    filters.sync()
    favorites.hidden = view.scope === 'published'
    setChoiceActive(favorites, view.filter === 'favorites')
  }
  function change() {
    view.page = 0
    sync()
    onChange()
  }
  sync()
  toolbar.append(modes.modes, count, favorites, filters.toggle, search, discovery)
  views.set(toolbar, () => ({
    ...view, tags: [...view.tags], searchQuery: search.value, searchOpen: !search.hidden, filtersOpen: !discovery.hidden,
  }))
  return { toolbar, search, searchToggle, count, view, ...pageControls(view, onChange) }
}
