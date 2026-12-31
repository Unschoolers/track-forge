import { ArcadeRows, type ArcadeLibrary } from '@/ui/editor/arcadeLibrary'
import { GAME_NAME } from '@/domain/gameBrand'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import { createMasteryStrip, trackMastery } from '@/ui/components/masteryStars'
import { isDriverXpCourseLengthEligible, masteryStars } from '@/domain/progression/driverXp'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { isSeededTrack, TRACK_FORGE_CREATOR } from '@/domain/track/trackCreator'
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
import { createTrackSummary } from '@/ui/components/trackSummary'
import { TRACK_TAGS, classifyGhostDuration, type TrackTagId } from '@/domain/track/trackDiscovery'
import { formatRaceTime } from '@/ui/format'

export interface TrackLibraryActions {
  readonly openDrift?: () => void
  readonly arcade?: ArcadeLibrary
  readonly share: (track: Track) => void
  readonly publish?: (track: Track) => void
  readonly discover?: (() => void) | undefined
  readonly importFile: (content: string) => void
  readonly receiveNearby?: () => void
  readonly close: () => void
  readonly create: () => void
  readonly selectForEdit: (id: TrackId) => void
  readonly selectForRace: (id: TrackId) => void
  readonly toggleFavorite: (id: TrackId) => void
  readonly setTags?: (id: TrackId, tags: readonly TrackTagId[]) => void
  readonly ghostTime?: (track: Track) => number | undefined
  readonly delete: (track: Track) => void
}

type LibraryScope = 'published' | 'all' | 'official' | 'mine' | 'downloaded'

export interface TrackLibraryViewState {
  readonly searchQuery: string
  readonly searchOpen?: boolean
  readonly filtersOpen?: boolean
  readonly filter: 'all' | 'favorites'
  readonly scope?: LibraryScope
  readonly scrollTop?: number
  readonly environment?: string
  readonly ghostDuration?: 'all' | 'short' | 'medium' | 'long'
  readonly tags?: readonly TrackTagId[]
  readonly page?: number
}

function selectedLibraryScope(modal: HTMLElement): LibraryScope {
  const scopes = ['published', 'downloaded', 'mine', 'official'] as const
  return scopes.find(scope => modal.querySelector(`[data-action="library-filter-${scope}"]`)?.getAttribute('aria-pressed') === 'true') ?? 'all'
}

/** Capture the library's user-facing view without making its markup host policy. */
export function captureTrackLibraryViewState(modal: HTMLElement): TrackLibraryViewState {
  const search = modal.querySelector<HTMLInputElement>('.track-library-search')
  return {
    searchQuery: search?.value ?? '',
    searchOpen: search ? !search.hidden : false,
    filtersOpen: modal.querySelector('[data-action="library-discovery-toggle"]')?.getAttribute('aria-expanded') === 'true',
    filter: modal.querySelector<HTMLButtonElement>('[data-action="library-filter-favorites"]')?.getAttribute('aria-pressed') === 'true'
      ? 'favorites'
      : 'all',
    scope: selectedLibraryScope(modal),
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
  readonly scope: LibraryScope
  readonly favoriteOnly: boolean
  readonly favorites: ReadonlySet<string>
  readonly environment: string
  readonly tags: ReadonlySet<TrackTagId>
  readonly duration: 'all' | 'short' | 'medium' | 'long'
  readonly ghostTime: (track: Track) => number | undefined
}

interface TrackCardContext {
  readonly arcade?: ArcadeRows | undefined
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

interface MutableLibraryView {
  filter: 'all' | 'favorites'
  scope: LibraryScope
  environment: string
  ghostDuration: 'all' | 'short' | 'medium' | 'long'
  tags: Set<TrackTagId>
  page: number
}

interface TrackLibraryControls {
  readonly toolbar: HTMLElement
  readonly search: HTMLInputElement
  readonly count: HTMLElement
  readonly pager: HTMLElement
  readonly previousPage: HTMLButtonElement
  readonly nextPage: HTMLButtonElement
  readonly pageLabel: HTMLElement
  readonly view: MutableLibraryView
}

interface LibraryMode {
  readonly race: boolean
  readonly racePicker: boolean
  readonly nearbySelection: boolean
  readonly nearbyHosting: boolean
  readonly cupSelection: boolean
  readonly choosingNearby: boolean
}

function libraryMode(purpose: Extract<AppSnapshot['overlay'], { type: 'track-library' }>['purpose']): LibraryMode {
  const race = purpose !== 'edit'
  const nearbySelection = purpose === 'nearby'
  const nearbyHosting = purpose === 'nearby-host'
  return { race, racePicker: purpose === 'race', nearbySelection, nearbyHosting,
    cupSelection: purpose === 'cup', choosingNearby: nearbySelection || nearbyHosting }
}

function libraryTitle(mode: LibraryMode): string {
  if (mode.cupSelection) return 'Add Cup track'
  if (mode.nearbyHosting) return 'Choose a track to host'
  if (mode.nearbySelection) return 'Choose the next track'
  return mode.race ? 'Choose a track' : 'Creator workshop'
}

function libraryDescription(mode: LibraryMode, admin?: boolean): string {
  if (!mode.race && admin) return 'Edit tracks and Arcade drafts. Find published games under More filters.'
  if (mode.cupSelection) return 'Choose a track to add to your Cup.'
  if (mode.nearbyHosting) return 'Select a circuit to open your nearby room.'
  if (mode.nearbySelection) return 'Pick a track for everyone in the room.'
  return mode.race ? 'Choose a circuit to race.' : 'Build a circuit, set a creator time, then publish it.'
}

function closeTrackLibrary(frame: ReturnType<typeof createModalFrame>, mode: LibraryMode, actions: TrackLibraryActions): void {
  const openMenu = frame.body.querySelector<HTMLDetailsElement>('.track-card-overflow[open]')
  if (!mode.race && openMenu && isCompactWorkshop()) {
    openMenu.querySelector('summary')?.click()
    return
  }
  actions.close()
}

function appendTrackLibraryFooter(frame: ReturnType<typeof createModalFrame>, mode: LibraryMode,
  actions: TrackLibraryActions, fileInput: HTMLInputElement): void {
  if (mode.race) {
    frame.footer.append(
      button('IMPORT', 'import-track-file', () => fileInput.click(), 'button'),
      mode.racePicker && actions.discover
        ? button('DISCOVER', 'library-discover', actions.discover, 'button')
        : button('BACK', 'library-back', actions.close, 'button'),
    )
    return
  }
  frame.footer.append(
    button('IMPORT', 'import-track-file', () => fileInput.click(), 'button'),
    ...(actions.receiveNearby ? [button('RECEIVE NEARBY', 'nearby-receive-track', actions.receiveNearby, 'button')] : []),
    button('＋ NEW TRACK', 'new-track', actions.create, 'button button-primary'),
  )
}

function matchesLibraryScope(track: Track, scope: LibraryScope): boolean {
  switch (scope) {
    case 'official': return OFFICIAL_TRACK_IDS.has(track.id)
    case 'mine': return !isSharedTrack(track) && !isSeededTrack(track)
    case 'downloaded': return isSharedTrack(track)
    default: return true
  }
}

function trackAuthor(track: Track): string | undefined {
  // Some official Cup courses still credit an individual designer.
  if (track.creator) return track.creator.id === TRACK_FORGE_CREATOR.id ? GAME_NAME : track.creator.name
  return isSeededTrack(track) ? GAME_NAME : undefined
}

function matchesTrackLibraryFilters(track: Track, filters: LibraryTrackFilters): boolean {
  if (!matchesLibraryScope(track, filters.scope)) return false
  if (filters.favoriteOnly && !filters.favorites.has(track.id)) return false
  if (filters.environment !== 'all' && normalizeTrackEnvironmentId(track.environmentId) !== filters.environment) return false
  if (filters.tags.size && ![...filters.tags].every(tag => track.tags?.includes(tag))) return false
  if (filters.duration !== 'all' && classifyGhostDuration(track.creatorChallenge?.time ?? filters.ghostTime(track)) !== filters.duration) return false
  if (!filters.query) return true
  return `#${track.shortCode ?? ''} ${track.shortCode ?? ''} ${track.name} ${trackAuthor(track) ?? ''}`
    .toLocaleLowerCase().includes(filters.query)
}

function isCompactWorkshop(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 700px) and (orientation: portrait)').matches
}

function appendTrackSharingActions(track: Track, options: HTMLDetailsElement, menu: HTMLElement, context: TrackCardContext, readOnly: boolean): void {
  if (isSeededTrack(track)) return
  const share = iconAction('SHARE', 'share', `share-${track.id}`, () => { options.open = false; context.actions.share(track) })
  share.setAttribute('aria-label', `Share ${track.name}`)
  menu.append(share)
  if (!readOnly && (!context.race || context.racePicker) && context.actions.publish) {
    const publish = iconAction('Publish', 'publish', `publish-${track.id}`, () => { options.open = false; context.actions.publish?.(track) })
    publish.setAttribute('aria-label', `Publish ${track.name} to marketplace`)
    menu.append(publish)
  }
}

function createTrackCardMenu(track: Track, official: boolean, context: TrackCardContext): HTMLElement | undefined {
  if (official || context.choosingNearby) return undefined
  const options = element('details', 'track-card-overflow')
  const trigger = element('summary', 'track-menu-trigger', '⋯')
  trigger.setAttribute('aria-label', `More actions for ${track.name}`)
  trigger.title = `More actions for ${track.name}`
  const menu = createUiSurface('div', 'track-card-menu', 'dense')
  const readOnly = isSharedTrack(track)
  if (context.racePicker) {
    const view = readOnly ? 'VIEW' : 'EDIT'
    const edit = iconAction(view, 'edit', `edit-${track.id}`, () => { options.open = false; context.actions.selectForEdit(track.id) })
    edit.setAttribute('aria-label', `${view === 'VIEW' ? 'View' : 'Edit'} ${track.name}`)
    menu.append(edit)
  }
  appendTrackSharingActions(track, options, menu, context, readOnly)
  if ((!context.race || context.racePicker) && !isSeededTrack(track)) {
    const remove = iconAction('DELETE', 'delete', `delete-${track.id}`, () => { options.open = false; context.actions.delete(track) }, 'danger')
    remove.setAttribute('aria-label', `Delete ${track.name}`)
    menu.append(remove)
  }
  const { setTags } = context.actions
  if (!context.race && !readOnly && setTags) {
    menu.append(createSavedTagEditor(track, tags => {
      setTags(track.id, tags)
      options.open = false
    }))
  }
  if (!menu.childElementCount) return undefined
  let scrollBeforeOpen = 0
  trigger.addEventListener('click', event => {
    for (const openMenu of context.list.querySelectorAll<HTMLDetailsElement>('details[open]')) {
      if (openMenu !== options) openMenu.open = false
    }
    const body = context.list.closest<HTMLElement>('.modal-body')
    if (context.race || !body || !isCompactWorkshop()) return
    event.preventDefault()
    if (options.open) {
      options.open = false
      body.scrollTop = scrollBeforeOpen
    } else {
      scrollBeforeOpen = body.scrollTop
      options.open = true
      body.scrollTop = 0
    }
  })
  options.append(trigger, menu)
  return options
}

function trackCardAction(context: TrackCardContext, readOnly: boolean): string {
  if (!context.race) return readOnly ? 'View' : 'Edit'
  if (context.cupSelection) return 'Add'
  return context.nearbyHosting ? 'Host' : 'Race'
}

function createTrackCard(track: Track, official: boolean, context: TrackCardContext): HTMLElement {
  const readOnly = isSharedTrack(track)
  const path = context.geometry.get(track).path
  const validation = validateTrack(track, path.totalLength, path)
  const selected = track.id === context.state.currentTrack?.id
  const card = createUiSurface('article', `track-card${context.race ? '' : ' edit'}${selected ? ' selected' : ''}`)
  const action = trackCardAction(context, readOnly)
  const select = button('', context.race ? `select-race-${track.id}` : `select-edit-${track.id}`,
    () => context.race ? context.actions.selectForRace(track.id) : context.actions.selectForEdit(track.id), 'track-card-select')
  select.setAttribute('aria-label', `${action} ${track.name}`)
  select.disabled = context.race && !validation.ready
  const ghostTime = track.creatorChallenge?.time ?? context.ghostTime(track)
  const summary = createTrackSummary({ path, firstPoint: track.points[0], title: track.name,
    author: trackAuthor(track) ?? 'Unknown creator', environmentId: normalizeTrackEnvironmentId(track.environmentId),
    ...(ghostTime !== undefined ? { ghostTime: `GHOST · ${formatRaceTime(ghostTime)}`, ghostClass: 'track-card-ghost-time' } : {}) })
  const metadata = createTrackMetadata(track, readOnly)
  appendTrackStatus(summary.copy, select, track, { official, validation, context })
  const mastery = validation.ready && isDriverXpCourseLengthEligible(path.totalLength) ? trackMastery(context.state.career, track) : undefined
  if (mastery) summary.copy.append(createMasteryStrip(masteryStars(mastery)))
  select.append(summary.preview, summary.copy)
  card.append(select, createFavoriteButton(track, context))
  if (metadata) card.append(metadata)
  const menu = createTrackCardMenu(track, official, context)
  if (menu) card.append(menu)
  appendCreatorNextStep(card, track, official, { validation, ghostTime, context })
  return card
}

/** Keep optional discovery and read-only details available without displacing the race identity. */
function createTrackMetadata(track: Track, readOnly: boolean): HTMLElement | undefined {
  const details = element('details', 'track-card-metadata')
  const summary = element('summary', 'track-card-metadata-toggle', 'Track details')
  summary.setAttribute('aria-label', `Track details for ${track.name}`)
  summary.title = `Track details for ${track.name}`
  const content = element('span', 'track-card-metadata-content')
  if (track.shortCode) content.append(element('span', 'track-card-code', `#${track.shortCode}`))
  if (track.tags?.length) content.append(element('span', 'track-card-tags', track.tags.map(tag => TRACK_TAGS.find(entry => entry.id === tag)?.label ?? tag).join(' · ')))
  if (readOnly) content.append(element('span', 'track-card-creator', 'Shared original · read-only'))
  if (!content.childElementCount) return undefined
  details.append(summary, content)
  return details
}

/** The card lens remains the sole optical surface; the next action is a native control. */
function appendCreatorNextStep(card: HTMLElement, track: Track, official: boolean,
  { validation, ghostTime, context }: { validation: ReturnType<typeof validateTrack>; ghostTime: number | undefined; context: TrackCardContext }): void {
  if (context.race || official || isSeededTrack(track) || isSharedTrack(track) || !validation.ready) return

  const publish = context.actions.publish
  const hasTime = ghostTime !== undefined && Number.isFinite(ghostTime) && ghostTime > 0
  const managePublication = Boolean(publish && (hasTime || track.shortCode))
  const label = managePublication ? track.shortCode ? 'Manage publication' : 'Publish track' : 'Test race'
  const next = button(label, `creator-next-${track.id}`, () => {
    if (managePublication && publish) publish(track)
    else context.actions.selectForRace(track.id)
  }, 'button creator-next-action')
  next.setAttribute('aria-label', `${label} · ${track.name}`)
  card.classList.add('creator-track-card')
  card.append(next)
}

function appendTrackStatus(copy: HTMLElement, select: HTMLButtonElement, track: Track, { official, validation, context }: {
  official: boolean
  validation: ReturnType<typeof validateTrack>
  context: TrackCardContext
}): void {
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

function initialLibraryScope(state: AppSnapshot, initial: TrackLibraryViewState | undefined): LibraryScope {
  const scope = initial?.scope ?? 'all'
  if (scope === 'published' && !(state.playgroundAuthor && state.overlay.type === 'track-library' && state.overlay.purpose === 'edit')) return 'all'
  return scope === 'official' && state.overlay.type === 'track-library' && state.overlay.purpose === 'edit' ? 'all' : scope
}

function initialLibraryView(state: AppSnapshot, initial: TrackLibraryViewState | undefined): MutableLibraryView {
  return {
    filter: initial?.filter ?? 'all',
    scope: initialLibraryScope(state, initial),
    environment: initial?.environment ?? 'all',
    ghostDuration: initial?.ghostDuration ?? 'all',
    tags: new Set<TrackTagId>((initial?.tags ?? []).slice(0, 3)),
    page: initial?.page ?? 0,
  }
}

function createTrackLibraryControls(state: AppSnapshot, initial: TrackLibraryViewState | undefined,
  onChange: () => void): TrackLibraryControls {
  const toolbar = element('div', 'track-library-toolbar')
  const view = initialLibraryView(state, initial)
  const { search, searchToggle } = createLibrarySearch(view, initial, onChange)
  const count = element('p', 'track-library-count')
  const { discovery, discoveryToggle, updateDiscoveryToggle, changeDiscovery } = createLibraryDiscovery(view, initial, onChange)
  const { scopeControls, addScopeButton, updateScopeButtons } = createLibraryScope(view, onChange, updateDiscoveryToggle)
  if (state.playgroundAuthor && state.overlay.type === 'track-library' && state.overlay.purpose === 'edit') {
    addScopeButton('Published', 'published', discovery)
    updateScopeButtons()
  }
  if (state.overlay.type === 'track-library' && state.overlay.purpose === 'race') {
    addScopeButton('Official circuits', 'official', discovery)
    updateScopeButtons()
    updateDiscoveryToggle()
  }
  toolbar.append(scopeControls, count, discoveryToggle, searchToggle, search, discovery)
  appendLibraryDiscoveryFilters(state, view, discovery, changeDiscovery)
  updateDiscoveryToggle()
  const pager = element('nav', 'track-library-pager')
  pager.setAttribute('aria-label', 'Track pages')
  const previousPage = button('Previous', 'library-page-previous', () => { view.page = Math.max(0, view.page - 1); onChange() })
  const pageLabel = element('span', 'track-library-page-label')
  const nextPage = button('Next', 'library-page-next', () => { view.page += 1; onChange() })
  pager.append(previousPage, pageLabel, nextPage)
  return { toolbar, search, count, pager, previousPage, nextPage, pageLabel, view }
}

function createLibrarySearch(view: MutableLibraryView, initial: TrackLibraryViewState | undefined, onChange: () => void) {
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'track-library-search'
  search.placeholder = 'Search circuits or creators'
  search.setAttribute('aria-label', 'Search tracks')
  search.value = initial?.searchQuery ?? ''
  search.id = 'track-library-search'
  search.dataset.action = 'library-search-input'
  search.hidden = !(initial?.searchOpen || search.value)
  const searchToggle = iconAction('Search circuits', 'search', 'library-search-toggle', () => setSearchOpen(Boolean(search.hidden)), 'track-library-search-toggle')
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
      view.page = 0
      onChange()
      searchToggle.focus()
    }
  }
  updateSearchToggle()
  search.addEventListener('input', () => { view.page = 0; onChange() })
  search.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    setSearchOpen(false)
  })
  return { search, searchToggle }
}

function createLibraryScope(view: MutableLibraryView, onChange: () => void, updateDiscoveryToggle: () => void) {
  const scopeControls = element('div', 'track-library-filter')
  scopeControls.setAttribute('role', 'group')
  scopeControls.setAttribute('aria-label', 'Filter circuits')
  const scopeButtons = new Map<LibraryScope, HTMLButtonElement>()
  const addScopeButton = (label: string, scope: LibraryScope, parent = scopeControls) => {
    const control = button(label, `library-filter-${scope}`, () => {
      view.scope = scope
      view.page = 0
      if (scope === 'all' || scope === 'published') view.filter = 'all'
      updateScopeButtons()
      updateFavoriteButton()
      updateDiscoveryToggle()
      onChange()
    }, 'track-library-filter-button')
    scopeButtons.set(scope, control)
    parent.append(control)
  }
  const updateScopeButtons = () => scopeButtons.forEach((control, scope) => {
    const selected = view.scope === scope
    control.classList.toggle('active', selected)
    control.setAttribute('aria-pressed', String(selected))
  })
  addScopeButton('All', 'all')
  scopeButtons.get('all')?.setAttribute('aria-label', 'All circuits')
  addScopeButton('My tracks', 'mine')
  addScopeButton('Downloaded', 'downloaded')
  const favorites = button('Favorites', 'library-filter-favorites', () => {
    view.filter = view.filter === 'favorites' ? 'all' : 'favorites'
    view.page = 0
    updateFavoriteButton()
    onChange()
  }, 'track-library-filter-button')
  favorites.setAttribute('aria-label', 'Favorites')
  const updateFavoriteButton = () => {
    const selected = view.filter === 'favorites'
    favorites.classList.toggle('active', selected)
    favorites.setAttribute('aria-pressed', String(selected))
  }
  scopeControls.append(favorites)
  updateScopeButtons()
  updateFavoriteButton()
  return { scopeControls, addScopeButton, updateScopeButtons }
}

function createLibraryDiscovery(view: MutableLibraryView, initial: TrackLibraryViewState | undefined, onChange: () => void) {
  const discovery = element('div', 'track-library-discovery')
  discovery.id = 'track-library-discovery'
  discovery.hidden = !initial?.filtersOpen
  const discoveryToggle = iconAction('More filters', 'filter', 'library-discovery-toggle', () => {
    discovery.hidden = !discovery.hidden
    updateDiscoveryToggle()
  }, 'track-library-search-toggle track-library-discovery-toggle')
  discoveryToggle.setAttribute('aria-controls', discovery.id)
  const updateDiscoveryToggle = () => {
    const active = Number(view.scope === 'official' || view.scope === 'published') + Number(view.environment !== 'all') + Number(view.ghostDuration !== 'all') + view.tags.size
    discoveryToggle.setAttribute('aria-expanded', String(!discovery.hidden))
    discoveryToggle.setAttribute('aria-label', active ? `More filters (${active} active)` : 'More filters')
    discoveryToggle.title = discoveryToggle.getAttribute('aria-label') ?? 'More filters'
    discoveryToggle.classList.toggle('active', active > 0)
  }
  const changeDiscovery = () => {
    view.page = 0
    updateDiscoveryToggle()
    onChange()
  }
  return { discovery, discoveryToggle, updateDiscoveryToggle, changeDiscovery }
}

function appendLibraryDiscoveryFilters(state: AppSnapshot, view: MutableLibraryView, discovery: HTMLElement, changeDiscovery: () => void): void {
  const environments = [...new Set([...state.tracks, ...OFFICIAL_TRACKS].map(track => normalizeTrackEnvironmentId(track.environmentId)))]
  const environment = document.createElement('select')
  environment.className = 'track-library-environment'
  environment.setAttribute('aria-label', 'Filter by environment')
  environment.append(new Option('All environments', 'all'), ...environments.map(id => new Option(id.replaceAll('-', ' '), id)))
  environment.value = environments.some(id => id === view.environment) ? view.environment : 'all'
  view.environment = environment.value
  environment.addEventListener('change', () => { view.environment = environment.value; changeDiscovery() })
  const duration = document.createElement('select')
  duration.className = 'track-library-ghost-duration'
  duration.setAttribute('aria-label', 'Filter by ghost duration')
  for (const [value, label] of [['all', 'Any ghost'], ['short', 'Short · under 60s'], ['medium', 'Medium · 60–180s'], ['long', 'Long · over 180s']] as const) duration.add(new Option(label, value))
  duration.value = view.ghostDuration
  duration.addEventListener('change', () => { view.ghostDuration = duration.value as MutableLibraryView['ghostDuration']; changeDiscovery() })
  const tagControls = element('div', 'track-library-tags')
  tagControls.setAttribute('role', 'group')
  tagControls.setAttribute('aria-label', 'Filter by tags')
  const tags = new Map<TrackTagId, HTMLButtonElement>()
  const updateTags = () => tags.forEach((control, tag) => {
    const selected = view.tags.has(tag)
    control.classList.toggle('active', selected)
    control.setAttribute('aria-pressed', String(selected))
    control.disabled = !selected && view.tags.size >= 3
  })
  for (const tag of TRACK_TAGS) {
    const control = button(tag.label, `library-tag-${tag.id}`, () => {
      if (view.tags.has(tag.id)) view.tags.delete(tag.id)
      else if (view.tags.size < 3) view.tags.add(tag.id)
      updateTags()
      changeDiscovery()
    }, 'track-library-filter-button track-library-tag-filter')
    control.dataset.tag = tag.id
    tags.set(tag.id, control)
    tagControls.append(control)
  }
  updateTags()
  discovery.append(environment, duration, tagControls)
}

function appendDriftEntry(header: HTMLElement, state: AppSnapshot, actions: TrackLibraryActions) {
  const { overlay } = state
  if (!state.playgroundAuthor || !actions.openDrift || overlay.type !== 'track-library') return
  if (overlay.purpose !== 'race' && overlay.purpose !== 'edit') return
  header.append(button('Drift', 'library-drift', actions.openDrift, 'tf-menu-action tf-menu-action--secondary'))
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
  const mode = libraryMode(state.overlay.purpose)
  const { race, racePicker, nearbyHosting, cupSelection, choosingNearby } = mode
  const frame = createModalFrame(libraryTitle(mode), libraryDescription(mode, state.playgroundAuthor),
    () => closeTrackLibrary(frame, mode, actions),
    race ? 'track-library-modal' : 'track-library-modal track-workshop-modal', race ? 'back' : 'screen')
  appendDriftEntry(frame.header, state, actions)
  frame.overlay.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
  const favorites = new Set(state.preferences.favoriteTrackIds ?? [])
  const libraryContent = element('div', 'track-library-content')
  const list = element('div', 'track-list')
  list.setAttribute('aria-live', 'polite')
  const controls = createTrackLibraryControls(state, initialViewState, () => {
    renderTracks()
    // An explicit filter or page change starts a new result view. Reset the
    // previous scroll offset before comparing populated and empty layouts.
    frame.body.scrollTop = 0
  })
  const { toolbar, pager } = controls
  libraryContent.append(toolbar, list)

  // A favorite official circuit ranks above non-favorite saved tracks as well.
  const libraryTracks = race ? [...state.tracks, ...OFFICIAL_TRACKS] : state.tracks
  const ghostTimes = new Map<string, number | undefined>()
  const ghostTimeFor = (track: Track): number | undefined => {
    if (!ghostTimes.has(track.id)) ghostTimes.set(track.id, actions.ghostTime?.(track))
    return ghostTimes.get(track.id)
  }
  const arcade = !race && state.playgroundAuthor && actions.arcade ? new ArcadeRows(actions.arcade) : undefined
  const cardContext: TrackCardContext = {
    arcade,
    state, actions, geometry, race, racePicker, choosingNearby, cupSelection, nearbyHosting, favorites, list, ghostTime: ghostTimeFor,
  }
  const renderTracks = () => {
    const visible = arcade?.tracks(libraryTracks, controls.view.scope === 'published') ?? libraryTracks
    renderLibraryTracks(cardContext, controls, visible, renderTracks)
    arcade?.showProblem(list)
  }
  renderTracks()
  if (arcade) void arcade.fill(renderTracks)

  const fileInput = createLibraryFileInput(actions)
  frame.body.append(libraryContent, pager, fileInput)
  appendTrackLibraryFooter(frame, mode, actions, fileInput)
  return frame.overlay
}

function renderLibraryTracks(cardContext: TrackCardContext, controls: TrackLibraryControls, libraryTracks: readonly Track[], refresh: () => void): void {
  const { state, favorites, list, ghostTime: ghostTimeFor } = cardContext
  const { search, count, pager, previousPage, nextPage, pageLabel, view } = controls
  const query = search.value.trim().toLocaleLowerCase()
  const filters: LibraryTrackFilters = {
    query,
    scope: view.scope,
    favoriteOnly: view.filter === 'favorites',
    favorites,
    environment: view.environment,
    tags: view.tags,
    duration: view.ghostDuration,
    ghostTime: ghostTimeFor,
  }
  const filteredTracks = orderLibraryTracks(libraryTracks, state.preferences.favoriteTrackIds)
    .filter(track => matchesTrackLibraryFilters(track, filters))
  const pageSize = 32
  const pageCount = Math.max(1, Math.ceil(filteredTracks.length / pageSize))
  view.page = Math.min(view.page, pageCount - 1)
  const tracks = filteredTracks.slice(view.page * pageSize, (view.page + 1) * pageSize)
  list.replaceChildren()
  count.textContent = filteredTracks.length
    ? `${view.page * pageSize + 1}–${view.page * pageSize + tracks.length} of ${filteredTracks.length}`
    : `0 circuits`
  list.dataset.page = String(view.page)
  previousPage.disabled = view.page === 0
  nextPage.disabled = view.page >= pageCount - 1
  pageLabel.textContent = `${view.page + 1} / ${pageCount}`
  pager.hidden = filteredTracks.length <= pageSize
  if (tracks.length === 0) {
    list.append(element('p', 'empty-state', libraryTracks.length === 0 ? 'No tracks saved yet.' : 'No circuits match this view.'))
    return
  }
  for (const track of tracks) {
    const item = cardContext.arcade?.card(track, cardContext.geometry, refresh)
    list.append(item ?? createTrackCard(track, OFFICIAL_TRACK_IDS.has(track.id), cardContext))
  }
}

function createLibraryFileInput(actions: TrackLibraryActions): HTMLInputElement {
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
  return fileInput
}
