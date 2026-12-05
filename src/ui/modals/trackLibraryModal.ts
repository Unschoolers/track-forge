import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { AppSnapshot } from '@/application/appState'
import { timeMedal } from '@/application/race/raceRecords'
import type { Track, TrackId } from '@/domain/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { iconAction } from '@/ui/components/trackActionButton'
import { createTrackCardCopy, createTrackPreview } from '@/ui/modals/trackPreview'
import { TRACK_TAGS, classifyGhostDuration, type TrackTagId } from '@/domain/track/trackDiscovery'
import { formatRaceTime } from '@/ui/format'

export interface TrackLibraryActions {
  readonly share: (track: Track) => void
  readonly publish?: (track: Track) => void
  readonly importFile: (content: string) => void
  readonly close: () => void
  readonly create: () => void
  readonly selectForEdit: (id: TrackId) => void
  readonly selectForRace: (id: TrackId) => void
  readonly toggleFavorite: (id: TrackId) => void
  readonly setTags?: (id: TrackId, tags: readonly TrackTagId[]) => void
  readonly ghostTime?: (track: Track) => number | undefined
  readonly delete: (track: Track) => void
}

export interface TrackLibraryViewState {
  readonly searchQuery: string
  readonly searchOpen?: boolean
  readonly filter: 'all' | 'favorites'
  readonly scope?: 'all' | 'mine' | 'downloaded'
  readonly scrollTop?: number
  readonly environment?: string
  readonly ghostDuration?: 'all' | 'short' | 'medium' | 'long'
  readonly tags?: readonly TrackTagId[]
  readonly page?: number
}

/** Capture the library's user-facing view without making its markup host policy. */
export function captureTrackLibraryViewState(modal: HTMLElement): TrackLibraryViewState {
  const search = modal.querySelector<HTMLInputElement>('.track-library-search')
  return {
    searchQuery: search?.value ?? '',
    searchOpen: search ? !search.hidden : false,
    filter: modal.querySelector<HTMLButtonElement>('[data-action="library-filter-favorites"]')?.getAttribute('aria-pressed') === 'true'
      ? 'favorites'
      : 'all',
    scope: modal.querySelector<HTMLButtonElement>('[data-action="library-filter-downloaded"]')?.getAttribute('aria-pressed') === 'true'
      ? 'downloaded'
      : modal.querySelector<HTMLButtonElement>('[data-action="library-filter-mine"]')?.getAttribute('aria-pressed') === 'true'
        ? 'mine'
        : 'all',
    scrollTop: modal.querySelector<HTMLElement>('.modal-body')?.scrollTop ?? 0,
    environment: modal.querySelector<HTMLSelectElement>('.track-library-environment')?.value ?? 'all',
    ghostDuration: (modal.querySelector<HTMLSelectElement>('.track-library-ghost-duration')?.value as TrackLibraryViewState['ghostDuration']) ?? 'all',
    tags: [...modal.querySelectorAll<HTMLButtonElement>('.track-library-tag-filter[aria-pressed="true"]')].map(tag => tag.dataset.tag as TrackTagId),
    page: Number(modal.querySelector<HTMLElement>('.track-list')?.dataset.page ?? 0),
  }
}

/** Restore after attachment and dialog focus management establish browser layout. */
export function restoreTrackLibraryViewState(modal: HTMLElement, state: TrackLibraryViewState): void {
  const body = modal.querySelector<HTMLElement>('.modal-body')
  if (body) body.scrollTop = state.scrollTop ?? 0
  const list = modal.querySelector<HTMLElement>('.track-list')
  if (list) list.dataset.page = String(state.page ?? 0)
}

// Built-in tracks are immutable; reuse identity collections on each library redraw.
const OFFICIAL_TRACKS = OFFICIAL_COURSES.map(({ track }) => track)
const OFFICIAL_TRACK_IDS = new Set(OFFICIAL_TRACKS.map(track => track.id))

/** Favorites float above recently edited tracks without changing persisted edit dates. */
export function orderLibraryTracks(tracks: readonly Track[], favoriteIds: readonly string[] = []): readonly Track[] {
  const favorites = new Set(favoriteIds)
  return [...tracks].sort((a, b) =>
    Number(favorites.has(b.id)) - Number(favorites.has(a.id)) ||
    b.updatedAt - a.updatedAt ||
    a.name.localeCompare(b.name),
  )
}

interface LibraryTrackFilters {
  readonly query: string
  readonly scope: 'all' | 'mine' | 'downloaded'
  readonly favoriteOnly: boolean
  readonly favorites: ReadonlySet<string>
  readonly environment: string
  readonly tags: ReadonlySet<TrackTagId>
  readonly duration: 'all' | 'short' | 'medium' | 'long'
  readonly ghostTime: (track: Track) => number | undefined
}

interface TrackCardContext {
  readonly state: AppSnapshot
  readonly actions: TrackLibraryActions
  readonly geometry: TrackGeometryService
  readonly race: boolean
  readonly racePicker: boolean
  readonly choosingNearby: boolean
  readonly cupSelection: boolean
  readonly nearbyHosting: boolean
  readonly favorites: ReadonlySet<string>
  readonly list: HTMLElement
  readonly ghostTime: (track: Track) => number | undefined
}

function matchesTrackLibraryFilters(track: Track, filters: LibraryTrackFilters): boolean {
  if (filters.scope === 'mine' && (isSharedTrack(track) || isSeededTrack(track))) return false
  if (filters.scope === 'downloaded' && !isSharedTrack(track)) return false
  if (filters.favoriteOnly && !filters.favorites.has(track.id)) return false
  if (filters.environment !== 'all' && normalizeTrackEnvironmentId(track.environmentId) !== filters.environment) return false
  if (filters.tags.size && ![...filters.tags].every(tag => track.tags?.includes(tag))) return false
  if (filters.duration !== 'all' && classifyGhostDuration(track.creatorChallenge?.time ?? filters.ghostTime(track)) !== filters.duration) return false
  if (!filters.query) return true
  return `#${track.shortCode ?? ''} ${track.shortCode ?? ''} ${track.name} ${track.creator?.name ?? ''}`
    .toLocaleLowerCase().includes(filters.query)
}

function createTagEditor(track: Track, actions: TrackLibraryActions, closeMenu: () => void): HTMLElement | undefined {
  if (!actions.setTags) return undefined
  const editor = element('div', 'track-tag-editor')
  editor.setAttribute('role', 'group')
  editor.setAttribute('aria-label', `Tags for ${track.name}`)
  const draftTags = new Set(track.tags ?? [])
  const choices = new Map<TrackTagId, HTMLButtonElement>()
  const updateChoices = () => choices.forEach((control, id) => {
    const selected = draftTags.has(id)
    control.classList.toggle('active', selected)
    control.setAttribute('aria-pressed', String(selected))
    control.disabled = !selected && draftTags.size >= 3
  })
  for (const tag of TRACK_TAGS) {
    const control = button(tag.label, `tag-${track.id}-${tag.id}`, () => {
      if (draftTags.has(tag.id)) draftTags.delete(tag.id)
      else if (draftTags.size < 3) draftTags.add(tag.id)
      updateChoices()
    }, 'track-library-filter-button track-card-tag-option')
    control.setAttribute('aria-pressed', String(draftTags.has(tag.id)))
    choices.set(tag.id, control)
    editor.append(control)
  }
  if (track.shortCode) editor.append(element('span', 'track-card-tag-note', 'Republish to update marketplace tags.'))
  editor.append(button('Save tags', `save-tags-${track.id}`, () => {
    actions.setTags?.(track.id, [...draftTags])
    closeMenu()
  }, 'track-library-filter-button track-card-tag-save'))
  updateChoices()
  return editor
}

function createTrackCardMenu(track: Track, official: boolean, context: TrackCardContext): HTMLElement | undefined {
  if (official || context.choosingNearby) return undefined
  const options = element('details', 'track-card-overflow')
  const trigger = element('summary', 'track-menu-trigger', '⋯')
  trigger.setAttribute('aria-label', `More actions for ${track.name}`)
  trigger.title = `More actions for ${track.name}`
  const menu = element('div', 'track-card-menu')
  const readOnly = isSharedTrack(track)
  if (context.racePicker) {
    const view = readOnly ? 'VIEW' : 'EDIT'
    const edit = iconAction(view, 'edit', `edit-${track.id}`, () => { options.open = false; context.actions.selectForEdit(track.id) })
    edit.setAttribute('aria-label', `${view === 'VIEW' ? 'View' : 'Edit'} ${track.name}`)
    menu.append(edit)
  }
  if (!isSeededTrack(track)) {
    const share = iconAction('SHARE', 'share', `share-${track.id}`, () => { options.open = false; context.actions.share(track) })
    share.setAttribute('aria-label', `Share ${track.name}`)
    menu.append(share)
    if (!readOnly && (!context.race || context.racePicker) && context.actions.publish) {
      const publish = iconAction('Publish', 'publish', `publish-${track.id}`, () => { options.open = false; context.actions.publish?.(track) })
      publish.setAttribute('aria-label', `Publish ${track.name} to marketplace`)
      menu.append(publish)
    }
  }
  if ((!context.race || context.racePicker) && !isSeededTrack(track)) {
    const remove = iconAction('DELETE', 'delete', `delete-${track.id}`, () => { options.open = false; context.actions.delete(track) }, 'danger')
    remove.setAttribute('aria-label', `Delete ${track.name}`)
    menu.append(remove)
  }
  if (!context.race && !readOnly && !official) {
    const editor = createTagEditor(track, context.actions, () => { options.open = false })
    if (editor) menu.append(editor)
  }
  if (!menu.childElementCount) return undefined
  trigger.addEventListener('click', () => {
    for (const openMenu of context.list.querySelectorAll<HTMLDetailsElement>('.track-card-overflow[open]')) {
      if (openMenu !== options) openMenu.open = false
    }
  })
  options.append(trigger, menu)
  return options
}

function createTrackCard(track: Track, official: boolean, context: TrackCardContext): HTMLElement {
  const readOnly = isSharedTrack(track)
  const path = context.geometry.get(track).path
  const validation = validateTrack(track, path.totalLength)
  const selected = track.id === context.state.currentTrack?.id
  const card = createUiSurface('article', `track-card${context.race ? '' : ' edit'}${selected ? ' selected' : ''}`)
  const action = context.race
    ? context.cupSelection ? 'Add' : context.nearbyHosting ? 'Host' : 'Race'
    : readOnly ? 'View' : 'Edit'
  const select = button('', context.race ? `select-race-${track.id}` : `select-edit-${track.id}`,
    () => context.race ? context.actions.selectForRace(track.id) : context.actions.selectForEdit(track.id), 'track-card-select')
  select.setAttribute('aria-label', `${action} ${track.name}`)
  select.disabled = context.race && !validation.ready
  const preview = createTrackPreview(path, track.points[0], track.environmentId)
  const copy = createTrackCardCopy(track.name, track.creator?.name ?? (official ? 'Track Forge' : 'Unknown creator'), normalizeTrackEnvironmentId(track.environmentId))
  if (track.shortCode) copy.append(element('span', 'track-card-code', `#${track.shortCode}`))
  const ghostTime = track.creatorChallenge?.time ?? context.ghostTime(track)
  if (ghostTime !== undefined) copy.append(element('span', 'track-card-ghost-time', `GHOST · ${formatRaceTime(ghostTime)}`))
  if (track.tags?.length) copy.append(element('span', 'track-card-tags', track.tags.map(tag => TRACK_TAGS.find(entry => entry.id === tag)?.label ?? tag).join(' · ')))
  if (readOnly) copy.append(element('span', 'track-card-creator', 'Shared original · read-only'))
  appendTrackStatus(copy, select, track, official, validation, context)
  select.append(preview, copy)
  card.append(select, createFavoriteButton(track, context))
  const menu = createTrackCardMenu(track, official, context)
  if (menu) card.append(menu)
  return card
}

function appendTrackStatus(copy: HTMLElement, select: HTMLButtonElement, track: Track, official: boolean,
  validation: ReturnType<typeof validateTrack>, context: TrackCardContext): void {
  if (!validation.ready) {
    const text = validation.code === 'missing-checkpoints' ? 'INCOMPLETE · Add checkpoints' : validation.message
    const status = element('span', 'track-card-unavailable', text)
    status.id = `track-status-${track.id}`
    if (context.race) select.setAttribute('aria-describedby', status.id)
    copy.append(status)
    return
  }
  if (context.race && official) {
    const medal = timeMedal(track, context.state.scoresByTrack[track.id] ?? [])
    if (medal) copy.append(element('span', 'track-card-medal', `${medal.toUpperCase()} MEDAL`))
  }
}

function createFavoriteButton(track: Track, context: TrackCardContext): HTMLButtonElement {
  const favorite = context.favorites.has(track.id)
  const control = button(favorite ? '★' : '☆', `favorite-${track.id}`, () => context.actions.toggleFavorite(track.id), 'track-card-favorite')
  control.setAttribute('aria-label', `${favorite ? 'Remove' : 'Add'} ${track.name} ${favorite ? 'from' : 'to'} favorites`)
  control.setAttribute('aria-pressed', String(favorite))
  control.title = favorite ? 'Remove favorite' : 'Add favorite'
  return control
}

export function createTrackLibraryModal(
  state: AppSnapshot,
  actions: TrackLibraryActions,
  geometry: TrackGeometryService,
  initialViewState?: TrackLibraryViewState,
): HTMLElement {
  if (state.overlay.type !== 'track-library') {
    throw new Error('Track library requires a track-library overlay')
  }
  const race = state.overlay.purpose !== 'edit'
  const racePicker = state.overlay.purpose === 'race'
  const nearbySelection = state.overlay.purpose === 'nearby'
  const nearbyHosting = state.overlay.purpose === 'nearby-host'
  const cupSelection = state.overlay.purpose === 'cup'
  const choosingNearby = nearbySelection || nearbyHosting
  const frame = createModalFrame(
    cupSelection ? 'Add Cup track' : nearbyHosting ? 'Choose a track to host' : nearbySelection ? 'Choose the next track' : race ? 'Choose a track' : 'Track garage',
    cupSelection ? 'Choose a track to add to your Cup.' : nearbyHosting ? 'Select a circuit to open your nearby room.'
      : nearbySelection ? 'Pick a track for everyone in the room.'
        : race ? 'Choose a circuit to race.'
          : 'Tap a track to open it. Star your favorites.',
    actions.close,
    'track-library-modal',
  )
  frame.overlay.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
  const favorites = new Set(state.preferences.favoriteTrackIds ?? [])
  const libraryContent = element('div', 'track-library-content')
  const toolbar = element('div', 'track-library-toolbar')
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'track-library-search'
  search.placeholder = 'Search circuits or creators'
  search.setAttribute('aria-label', 'Search tracks')
  search.value = initialViewState?.searchQuery ?? ''
  search.id = 'track-library-search'
  search.dataset.action = 'library-search-input'
  search.hidden = !(initialViewState?.searchOpen || search.value)
  const searchToggle = iconAction('Search circuits', 'search', 'library-search-toggle', () => setSearchOpen(search.hidden === true), 'track-library-search-toggle')
  searchToggle.setAttribute('aria-controls', search.id)
  const updateSearchToggle = () => {
    const label = search.hidden ? 'Search circuits' : 'Close search'
    searchToggle.setAttribute('aria-expanded', String(!search.hidden))
    searchToggle.setAttribute('aria-label', label)
    searchToggle.title = label
  }
  const setSearchOpen = (open: boolean) => {
    search.hidden = !open
    updateSearchToggle()
    if (open) search.focus()
    else {
      search.value = ''
      renderTracks()
      searchToggle.focus()
    }
  }
  updateSearchToggle()
  const filter = element('div', 'track-library-filter')
  filter.setAttribute('role', 'group')
  filter.setAttribute('aria-label', 'Filter circuits')
  const initialFilter = initialViewState?.filter ?? 'all'
  const initialScope = initialViewState?.scope ?? 'all'
  const allFilter = button('All', 'library-filter-all', () => setScope('all'), `track-library-filter-button${initialScope === 'all' ? ' active' : ''}`)
  allFilter.setAttribute('aria-label', 'All circuits')
  const mineFilter = button('My tracks', 'library-filter-mine', () => setScope('mine'), `track-library-filter-button${initialScope === 'mine' ? ' active' : ''}`)
  const downloadedFilter = button('Downloaded', 'library-filter-downloaded', () => setScope('downloaded'), `track-library-filter-button${initialScope === 'downloaded' ? ' active' : ''}`)
  allFilter.setAttribute('aria-pressed', String(initialScope === 'all'))
  mineFilter.setAttribute('aria-pressed', String(initialScope === 'mine'))
  downloadedFilter.setAttribute('aria-pressed', String(initialScope === 'downloaded'))
  const favoritesFilter = button('Favorites', 'library-filter-favorites', () => setFilter(activeFilter === 'favorites' ? 'all' : 'favorites'), `track-library-filter-button${initialFilter === 'favorites' ? ' active' : ''}`)
  favoritesFilter.setAttribute('aria-pressed', String(initialFilter === 'favorites'))
  filter.append(allFilter, mineFilter, downloadedFilter, favoritesFilter)
  const count = element('p', 'track-library-count')
  toolbar.append(filter, count, searchToggle, search)
  const list = element('div', 'track-list')
  list.setAttribute('aria-live', 'polite')
  libraryContent.append(toolbar, list)
  let activeFilter: 'all' | 'favorites' = initialFilter
  let activeScope: 'all' | 'mine' | 'downloaded' = initialScope
  let activeEnvironment = initialViewState?.environment ?? 'all'
  let activeDuration = initialViewState?.ghostDuration ?? 'all'
  let activeTags = new Set<TrackTagId>((initialViewState?.tags ?? []).slice(0, 3))
  let activePage = initialViewState?.page ?? 0
  const environmentFilter = document.createElement('select')
  environmentFilter.className = 'track-library-environment'
  environmentFilter.setAttribute('aria-label', 'Filter by environment')
  const environments = [...new Set([...state.tracks, ...OFFICIAL_TRACKS].map(track => normalizeTrackEnvironmentId(track.environmentId)))]
  environmentFilter.append(new Option('All environments', 'all'), ...environments.map(id => new Option(id.replaceAll('-', ' '), id)))
  environmentFilter.value = environments.includes(activeEnvironment as typeof environments[number]) ? activeEnvironment : 'all'
  activeEnvironment = environmentFilter.value
  const durationFilter = document.createElement('select')
  durationFilter.className = 'track-library-ghost-duration'
  durationFilter.setAttribute('aria-label', 'Filter by ghost duration')
  for (const [value, label] of [['all', 'Any ghost'], ['short', 'Short · under 60s'], ['medium', 'Medium · 60–180s'], ['long', 'Long · over 180s']] as const) durationFilter.add(new Option(label, value))
  durationFilter.value = activeDuration
  const tagFilters = element('div', 'track-library-tags')
  tagFilters.setAttribute('role', 'group')
  tagFilters.setAttribute('aria-label', 'Filter by tags')
  const tagButtons = TRACK_TAGS.map(tag => {
    const control = button(tag.label, `library-tag-${tag.id}`, () => {
      if (activeTags.has(tag.id)) activeTags.delete(tag.id)
      else if (activeTags.size < 3) activeTags.add(tag.id)
      else return
      activePage = 0
      updateTagFilters()
      renderTracks()
    }, 'track-library-filter-button track-library-tag-filter')
    control.dataset.tag = tag.id
    control.setAttribute('aria-pressed', String(activeTags.has(tag.id)))
    return control
  })
  const updateTagFilters = () => tagButtons.forEach(control => {
    const selected = activeTags.has(control.dataset.tag as TrackTagId)
    control.classList.toggle('active', selected)
    control.setAttribute('aria-pressed', String(selected))
    control.disabled = !selected && activeTags.size >= 3
  })
  updateTagFilters()
  tagFilters.append(...tagButtons)
  environmentFilter.addEventListener('change', () => { activeEnvironment = environmentFilter.value; activePage = 0; renderTracks() })
  durationFilter.addEventListener('change', () => { activeDuration = durationFilter.value as NonNullable<TrackLibraryViewState['ghostDuration']>; activePage = 0; renderTracks() })
  const pager = element('nav', 'track-library-pager')
  pager.setAttribute('aria-label', 'Track pages')
  const previousPage = button('Previous', 'library-page-previous', () => { activePage = Math.max(0, activePage - 1); renderTracks() })
  const pageLabel = element('span', 'track-library-page-label')
  const nextPage = button('Next', 'library-page-next', () => { activePage += 1; renderTracks() })
  pager.append(previousPage, pageLabel, nextPage)
  list.dataset.page = String(activePage)
  toolbar.append(environmentFilter, durationFilter, tagFilters)
  const updateScope = () => {
    for (const [control, scope] of [[allFilter, 'all'], [mineFilter, 'mine'], [downloadedFilter, 'downloaded']] as const) {
      const selected = activeScope === scope
      control.classList.toggle('active', selected)
      control.setAttribute('aria-pressed', String(selected))
    }
  }
  const setScope = (next: 'all' | 'mine' | 'downloaded') => {
    activeScope = next
    activePage = 0
    if (next === 'all') {
      activeFilter = 'all'
      favoritesFilter.classList.remove('active')
      favoritesFilter.setAttribute('aria-pressed', 'false')
    }
    updateScope()
    renderTracks()
  }
  const setFilter = (next: 'all' | 'favorites') => {
    activeFilter = next
    activePage = 0
    favoritesFilter.classList.toggle('active', next === 'favorites')
    favoritesFilter.setAttribute('aria-pressed', String(next === 'favorites'))
    renderTracks()
  }

  // A favorite official circuit ranks above non-favorite saved tracks as well.
  const libraryTracks = race ? [...state.tracks, ...OFFICIAL_TRACKS] : state.tracks
  const ghostTimes = new Map<string, number | undefined>()
  const ghostTimeFor = (track: Track): number | undefined => {
    if (!ghostTimes.has(track.id)) ghostTimes.set(track.id, actions.ghostTime?.(track))
    return ghostTimes.get(track.id)
  }
  const cardContext: TrackCardContext = {
    state, actions, geometry, race, racePicker, choosingNearby, cupSelection, nearbyHosting, favorites, list, ghostTime: ghostTimeFor,
  }
  const renderTracks = () => {
    const query = search.value.trim().toLocaleLowerCase()
    const filters: LibraryTrackFilters = {
      query,
      scope: activeScope,
      favoriteOnly: activeFilter === 'favorites',
      favorites,
      environment: activeEnvironment,
      tags: activeTags,
      duration: activeDuration,
      ghostTime: ghostTimeFor,
    }
    const filteredTracks = orderLibraryTracks(libraryTracks, state.preferences.favoriteTrackIds)
      .filter(track => matchesTrackLibraryFilters(track, filters))
    const pageSize = 32
    const pageCount = Math.max(1, Math.ceil(filteredTracks.length / pageSize))
    activePage = Math.min(activePage, pageCount - 1)
    const tracks = filteredTracks.slice(activePage * pageSize, (activePage + 1) * pageSize)
    list.replaceChildren()
    count.textContent = filteredTracks.length
      ? `${activePage * pageSize + 1}–${activePage * pageSize + tracks.length} of ${filteredTracks.length}`
      : `0 circuits`
    list.dataset.page = String(activePage)
    previousPage.disabled = activePage === 0
    nextPage.disabled = activePage >= pageCount - 1
    pageLabel.textContent = `${activePage + 1} / ${pageCount}`
    pager.hidden = filteredTracks.length <= pageSize
    if (tracks.length === 0) {
      list.append(element('p', 'empty-state', libraryTracks.length === 0 ? 'No tracks saved yet.' : 'No circuits match this view.'))
      return
    }
    for (const track of tracks) list.append(createTrackCard(track, OFFICIAL_TRACK_IDS.has(track.id), cardContext))
  }
  search.addEventListener('input', () => { activePage = 0; renderTracks() })
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setSearchOpen(false)
    }
  })
  renderTracks()

  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = '.trackforge,.trackforge.json,.json,application/json,application/vnd.trackforge.track+json'
  fileInput.hidden = true
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.item(0)
    if (!file) return
    if (file.size > 2_000_000) { actions.importFile(''); return }
    void file.text().then(actions.importFile).catch(() => actions.importFile(''))
    fileInput.value = ''
  })
  frame.body.append(libraryContent, pager, fileInput)
  if (!race) {
    frame.footer.append(
      button('IMPORT', 'import-track-file', () => fileInput.click(), 'button'),
      button('＋ NEW TRACK', 'new-track', actions.create, 'button button-primary'),
    )
  } else {
    frame.footer.append(
      button('IMPORT', 'import-track-file', () => fileInput.click(), 'button'),
      button('BACK', 'library-back', actions.close, 'button'),
    )
  }
  return frame.overlay
}
