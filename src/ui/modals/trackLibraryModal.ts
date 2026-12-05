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

function formatGhostTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = (seconds % 60).toFixed(1).padStart(4, '0')
  return `${minutes}:${remainder}`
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
  let activeTags = new Set<TrackTagId>(initialViewState?.tags ?? [])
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
      else activeTags.add(tag.id)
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
  })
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

  const cardFor = (track: Track, official = false): HTMLElement => {
    const readOnly = isSharedTrack(track)
    const path = geometry.get(track).path
    const validation = validateTrack(track, path.totalLength)
    const card = createUiSurface('article', `track-card${race ? '' : ' edit'}${track.id === state.currentTrack?.id ? ' selected' : ''}`)
    const select = button('', race ? `select-race-${track.id}` : `select-edit-${track.id}`,
      () => race ? actions.selectForRace(track.id) : actions.selectForEdit(track.id), 'track-card-select')
    const action = race ? cupSelection ? 'Add' : nearbyHosting ? 'Host' : 'Race' : readOnly ? 'View' : 'Edit'
    select.setAttribute('aria-label', `${action} ${track.name}`)
    select.disabled = race && !validation.ready

    const preview = createTrackPreview(path, track.points[0], track.environmentId)
    const copy = createTrackCardCopy(track.name, track.creator?.name ?? (official ? 'Track Forge' : 'Unknown creator'), normalizeTrackEnvironmentId(track.environmentId))
    if (track.shortCode) copy.append(element('span', 'track-card-code', `#${track.shortCode}`))
    const ghostTime = track.creatorChallenge?.time ?? actions.ghostTime?.(track)
    if (ghostTime !== undefined) copy.append(element('span', 'track-card-ghost-time', `GHOST · ${formatGhostTime(ghostTime)}`))
    if (track.tags?.length) copy.append(element('span', 'track-card-tags', track.tags.map(tag => TRACK_TAGS.find(entry => entry.id === tag)?.label ?? tag).join(' · ')))
    if (readOnly) copy.append(element('span', 'track-card-creator', 'Shared original · read-only'))
    if (!validation.ready) {
      const status = element('span', 'track-card-unavailable',
        validation.code === 'missing-checkpoints' ? 'INCOMPLETE · Add checkpoints' : validation.message)
      status.id = `track-status-${track.id}`
      if (race) select.setAttribute('aria-describedby', status.id)
      copy.append(status)
    } else if (race && official) {
      const medal = timeMedal(track, state.scoresByTrack[track.id] ?? [])
      if (medal) copy.append(element('span', 'track-card-medal', `${medal.toUpperCase()} MEDAL`))
    }
    select.append(preview, copy)
    card.append(select)

    const favorite = button(favorites.has(track.id) ? '★' : '☆', `favorite-${track.id}`, () => actions.toggleFavorite(track.id), 'track-card-favorite')
    favorite.setAttribute('aria-label', `${favorites.has(track.id) ? 'Remove' : 'Add'} ${track.name} ${favorites.has(track.id) ? 'from' : 'to'} favorites`)
    favorite.setAttribute('aria-pressed', String(favorites.has(track.id)))
    favorite.title = favorites.has(track.id) ? 'Remove favorite' : 'Add favorite'
    card.append(favorite)

    function appendCardActions(): void {
    if (!official && !choosingNearby) {
      const options = element('details', 'track-card-overflow')
      const trigger = element('summary', 'track-menu-trigger', '⋯')
      trigger.setAttribute('aria-label', `More actions for ${track.name}`)
      trigger.title = `More actions for ${track.name}`
      const menu = element('div', 'track-card-menu')
      if (racePicker) {
        const edit = iconAction(readOnly ? 'VIEW' : 'EDIT', 'edit', `edit-${track.id}`, () => { options.open = false; actions.selectForEdit(track.id) })
        edit.setAttribute('aria-label', `${readOnly ? 'View' : 'Edit'} ${track.name}`)
        menu.append(edit)
      }
      if (!isSeededTrack(track)) {
        const share = iconAction('SHARE', 'share', `share-${track.id}`, () => { options.open = false; actions.share(track) })
        share.setAttribute('aria-label', `Share ${track.name}`)
        menu.append(share)
        if (!readOnly && (!race || racePicker) && actions.publish) {
          const publish = iconAction('Publish', 'publish', `publish-${track.id}`, () => { options.open = false; actions.publish?.(track) })
          publish.setAttribute('aria-label', `Publish ${track.name} to marketplace`)
          menu.append(publish)
        }
      }
      if ((!race || racePicker) && !isSeededTrack(track)) {
        const remove = iconAction('DELETE', 'delete', `delete-${track.id}`, () => { options.open = false; actions.delete(track) }, 'danger')
        remove.setAttribute('aria-label', `Delete ${track.name}`)
        menu.append(remove)
      }
      if (!race && !readOnly && !official && actions.setTags) {
        const tagEditor = element('div', 'track-tag-editor')
        tagEditor.setAttribute('role', 'group')
        tagEditor.setAttribute('aria-label', `Tags for ${track.name}`)
        for (const tag of TRACK_TAGS) {
          const chosen = track.tags?.includes(tag.id) ?? false
          const toggle = button(tag.label, `tag-${track.id}-${tag.id}`, () => {
            const tags = new Set(track.tags ?? [])
            if (tags.has(tag.id)) tags.delete(tag.id)
            else if (tags.size < 3) tags.add(tag.id)
            else return
            actions.setTags?.(track.id, [...tags])
          }, 'track-library-filter-button track-card-tag-option')
          toggle.setAttribute('aria-pressed', String(chosen))
          tagEditor.append(toggle)
        }
        menu.append(tagEditor)
      }
      if (menu.childElementCount) {
        trigger.addEventListener('click', () => {
          for (const openMenu of list.querySelectorAll<HTMLDetailsElement>('.track-card-overflow[open]')) {
            if (openMenu !== options) openMenu.open = false
          }
        })
        options.append(trigger, menu)
        card.append(options)
      }
    }
    }
    appendCardActions()
    return card
  }

  // A favorite official circuit ranks above non-favorite saved tracks as well.
  const libraryTracks = race ? [...state.tracks, ...OFFICIAL_TRACKS] : state.tracks
  const renderTracks = () => {
    const query = search.value.trim().toLocaleLowerCase()
    const filteredTracks = orderLibraryTracks(libraryTracks, state.preferences.favoriteTrackIds).filter(track => {
      if (activeScope === 'mine' && (isSharedTrack(track) || isSeededTrack(track))) return false
      if (activeScope === 'downloaded' && !isSharedTrack(track)) return false
      if (activeFilter === 'favorites' && !favorites.has(track.id)) return false
      if (activeEnvironment !== 'all' && normalizeTrackEnvironmentId(track.environmentId) !== activeEnvironment) return false
      if (activeTags.size && ![...activeTags].every(tag => track.tags?.includes(tag))) return false
      if (activeDuration !== 'all') {
        const creatorGhost = track.creatorChallenge?.time
        const localGhost = (state.scoresByTrack[track.id] ?? []).reduce<number | undefined>((best, record) => best === undefined || record.time < best ? record.time : best, undefined)
        if (classifyGhostDuration(creatorGhost ?? localGhost) !== activeDuration) return false
      }
      if (!query) return true
      return `${track.shortCode ?? ''} ${track.name} ${track.creator?.name ?? ''}`.toLocaleLowerCase().includes(query)
    })
    const pageSize = 32
    const pageCount = Math.max(1, Math.ceil(filteredTracks.length / pageSize))
    activePage = Math.min(activePage, pageCount - 1)
    const tracks = filteredTracks.slice(activePage * pageSize, (activePage + 1) * pageSize)
    list.replaceChildren()
    count.textContent = `${tracks.length} ${tracks.length === 1 ? 'circuit' : 'circuits'}`
    list.dataset.page = String(activePage)
    previousPage.disabled = activePage === 0
    nextPage.disabled = activePage >= pageCount - 1
    pageLabel.textContent = `${activePage + 1} / ${pageCount}`
    if (tracks.length === 0) {
      list.append(element('p', 'empty-state', libraryTracks.length === 0 ? 'No tracks saved yet.' : 'No circuits match this view.'))
      return
    }
    for (const track of tracks) list.append(cardFor(track, OFFICIAL_TRACK_IDS.has(track.id)))
  }
  search.addEventListener('input', renderTracks)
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
