import { createRaceIcon } from '@/ui/components/raceIcon'
import { DRIFT_PRACTICE, driftPractice } from '@/application/race/driftPractice'
import { describeDrift } from './driftSolo'
import { createTrackLibraryControls, type LibraryScope, type TrackLibraryViewState } from './trackLibraryFilters'
export { captureTrackLibraryViewState, type TrackLibraryViewState } from './trackLibraryFilters'
import { ArcadeRows, type ArcadeLibrary } from '@/ui/editor/arcadeLibrary'
import { GAME_NAME } from '@/domain/gameBrand'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import { createMasteryStrip, trackMastery } from '@/ui/components/masteryStars'
import { isDriverXpCourseLengthEligible, masteryStars } from '@/domain/progression/driverXp'
import { driftMasteryStars } from '@/domain/progression/driftMastery'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { layoutFromRoad } from '@/domain/track/driftTrack'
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
import { trackTagLabels, classifyGhostDuration, type TrackTagId } from '@/domain/track/trackDiscovery'
import { formatRaceTime } from '@/ui/format'

export interface TrackLibraryActions {
  readonly drift?: (command: { type: 'new-drift-course'; route: 'circuit' | 'point-to-point' }) => void
  readonly canPublishDrift?: (track: Track) => boolean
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

/** Restore after attachment and dialog focus management establish browser layout. */
export function restoreTrackLibraryViewState(modal: HTMLElement, state: TrackLibraryViewState): void {
  const body = modal.querySelector<HTMLElement>('.modal-body')
  if (body) body.scrollTop = state.scrollTop ?? 0
}

// Built-in tracks are immutable; reuse identity collections on each library redraw.
const OFFICIAL_TRACKS = OFFICIAL_COURSES.map(({ track }) => track)
const OFFICIAL_TRACK_IDS = new Set(OFFICIAL_TRACKS.map(track => track.id))

/** Favorites float above recently edited tracks without changing persisted edit dates. */
function orderLibraryTracks(tracks: readonly Track[], favorites: ReadonlySet<string>): readonly Track[] {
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

function libraryDescription(mode: LibraryMode): string {
  if (mode.cupSelection) return 'Choose a track to add to your Cup.'
  if (mode.nearbyHosting) return 'Choose a Race or Drift track for your room.'
  if (mode.nearbySelection) return 'Pick a track for everyone in the room.'
  return ''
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
    case 'practice': return driftPractice(track)
    case 'official': return OFFICIAL_TRACK_IDS.has(track.id)
    case 'mine': return !isSharedTrack(track) && !isSeededTrack(track)
    case 'downloaded': return isSharedTrack(track)
    default: return true
  }
}

function trackAuthor(track: Track): string | undefined {
  // Some official Cup courses still credit an individual designer.
  if (driftPractice(track)) return 'Practice'
  if (track.creator) return track.creator.id === TRACK_FORGE_CREATOR.id ? GAME_NAME : track.creator.name
  return isSeededTrack(track) ? GAME_NAME : undefined
}

function matchesTrackLibraryFilters(track: Track, filters: LibraryTrackFilters): boolean {
  if (!matchesLibraryScope(track, filters.scope)) return false
  if (filters.favoriteOnly && !filters.favorites.has(track.id)) return false
  if (filters.environment !== 'all' && normalizeTrackEnvironmentId(track.environmentId) !== filters.environment) return false
  if (filters.tags.size && ![...filters.tags].every(tag => track.tags?.includes(tag))) return false
  if (filters.duration !== 'all' && classifyGhostDuration(track.creatorChallenge?.time ?? filters.ghostTime(track)) !== filters.duration) return false
  return matchesSearch(track, filters.query)
}

function matchesSearch(track: Track, query: string): boolean {
  if (!query) return true
  return `#${track.shortCode ?? ''} ${track.shortCode ?? ''} ${track.name} ${trackAuthor(track) ?? ''}`
    .toLocaleLowerCase().includes(query)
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

function trackSelect(track: Track, context: TrackCardContext, action: string) {
  const { actions, race } = context
  const practice = !context.choosingNearby && driftPractice(track)
  const key = practice ? (track.routeKind === 'circuit' ? 'drift-new-circuit' : 'drift-new-sprint')
    : `select-${race ? 'race' : 'edit'}-${track.id}`
  const control = button('', key, () => {
    if (practice && track.routeKind) actions.drift?.({ type: 'new-drift-course', route: track.routeKind })
    else if (race) actions.selectForRace(track.id)
    else actions.selectForEdit(track.id)
  }, 'track-card-select')
  control.setAttribute('aria-label', `${action} ${track.name}${track.drift ? ', Drift' : ''}`)
  return control
}

function addDriftSummary(card: HTMLElement, copy: HTMLElement, track: Track) {
  if (!track.drift || !track.routeKind) return
  card.classList.add('drift-course-card')
  const badge = element('span', 'drift-card-label', describeDrift({ routeKind: track.routeKind, ...track.drift }))
  const icon = createRaceIcon('drift', 'library-mode-icon')
  icon.setAttribute('aria-label', 'Drift')
  badge.prepend(icon)
  copy.append(badge)
}

function cardGhostTime(track: Track, context: TrackCardContext) {
  return track.drift ? undefined : track.creatorChallenge?.time ?? context.ghostTime(track)
}

function appendMastery(copy: HTMLElement, track: Track, length: number, context: TrackCardContext) {
  if (track.drift) {
    const mastery = context.state.career?.progress.driftMastery?.[driftMasteryCourse(layoutFromRoad(track, track.drift))]
    if (mastery) copy.append(createMasteryStrip(driftMasteryStars(mastery)))
    return
  }
  if (!isDriverXpCourseLengthEligible(length)) return
  const mastery = trackMastery(context.state.career, track)
  if (mastery) copy.append(createMasteryStrip(masteryStars(mastery)))
}

function createTrackCard(track: Track, official: boolean, context: TrackCardContext): HTMLElement {
  const readOnly = isSharedTrack(track)
  const path = context.geometry.get(track).path
  const validation = validateTrack(track, path.totalLength, path)
  const selected = track.id === context.state.currentTrack?.id
  const card = createUiSurface('article', `track-card${context.race ? '' : ' edit'}${selected ? ' selected' : ''}`)
  const action = trackCardAction(context, readOnly)
  const select = trackSelect(track, context, action)
  select.disabled = context.race && !validation.ready
  const ghostTime = cardGhostTime(track, context)
  const summary = createTrackSummary({ path, firstPoint: track.points[0], title: track.name,
    author: trackAuthor(track) ?? 'Unknown creator', environmentId: normalizeTrackEnvironmentId(track.environmentId),
    ...(ghostTime !== undefined ? { ghostTime: `GHOST · ${formatRaceTime(ghostTime)}`, ghostClass: 'track-card-ghost-time' } : {}) })
  addDriftSummary(card, summary.copy, track)
  const metadata = createTrackMetadata(track, readOnly)
  appendTrackStatus(summary.copy, select, track, { official, validation, context })
  if (validation.ready) appendMastery(summary.copy, track, path.totalLength, context)
  select.append(summary.preview, summary.copy)
  card.append(select)
  if (!driftPractice(track)) card.append(createFavoriteButton(track, context))
  if (metadata) card.append(metadata)
  const menu = createTrackCardMenu(track, official || driftPractice(track), context)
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
  const tags = trackTagLabels(track.tags)
  if (tags) content.append(element('span', 'track-card-tags', tags))
  if (readOnly) content.append(element('span', 'track-card-creator', 'Shared original · read-only'))
  if (!content.childElementCount) return undefined
  details.append(summary, content)
  return details
}

function creatorAction(track: Track, context: TrackCardContext, ghostTime?: number) {
  const { publish } = context.actions
  const hasTime = ghostTime !== undefined && Number.isFinite(ghostTime) && ghostTime > 0
  const verified = track.drift ? context.actions.canPublishDrift?.(track) : hasTime
  const managePublication = Boolean(publish && (verified || track.shortCode))
  const label = managePublication ? track.shortCode ? 'Manage publication' : 'Publish track' : track.drift ? 'Test Drift' : 'Test race'
  return { label, managePublication }
}

/** The card lens remains the sole optical surface; the next action is a native control. */
function appendCreatorNextStep(card: HTMLElement, track: Track, official: boolean,
  { validation, ghostTime, context }: { validation: ReturnType<typeof validateTrack>; ghostTime: number | undefined; context: TrackCardContext }): void {
  if (context.race || official || isSeededTrack(track) || isSharedTrack(track) || !validation.ready) return

  const publish = context.actions.publish
  const { label, managePublication } = creatorAction(track, context, ghostTime)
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

function libraryCourses(state: AppSnapshot, { race, cupSelection }: LibraryMode, actions: TrackLibraryActions) {
  const drift = Boolean(state.driftAvailable && actions.drift && !cupSelection)
  const regular = race ? [...state.tracks, ...OFFICIAL_TRACKS] : state.tracks
  const libraryTracks = drift ? [...regular, ...DRIFT_PRACTICE] : regular.filter(track => !track.drift)
  return { drift, libraryTracks }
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
  const frame = createModalFrame(libraryTitle(mode), libraryDescription(mode),
    () => closeTrackLibrary(frame, mode, actions),
    race ? 'track-library-modal' : 'track-library-modal track-workshop-modal', race ? 'back' : 'screen')
  frame.overlay.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
  const favorites = new Set(state.preferences.favoriteTrackIds ?? [])
  const libraryContent = element('div', 'track-library-content')
  const list = element('div', 'track-list')
  list.setAttribute('aria-live', 'polite')
  const { drift, libraryTracks } = libraryCourses(state, mode, actions)
  const environments = new Set(libraryTracks.map(track => normalizeTrackEnvironmentId(track.environmentId)))
  const controls = createTrackLibraryControls(state, initialViewState, { drift, environments }, () => {
    renderTracks()
    // An explicit filter or page change starts a new result view. Reset the
    // previous scroll offset before comparing populated and empty layouts.
    frame.body.scrollTop = 0
  })
  const { toolbar, pager } = controls
  libraryContent.append(toolbar, list)

  frame.header.append(controls.searchToggle)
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
    const { discipline, scope } = controls.view
    frame.overlay.dataset.discipline = discipline
    const visible = discipline === 'all' && arcade ? arcade.tracks(libraryTracks, scope === 'published') : libraryTracks
    renderLibraryTracks(cardContext, controls, visible, renderTracks)
    if (discipline === 'all') arcade?.showProblem(list)
    if (discipline !== 'race' && state.driftProblem) list.prepend(element('p', 'empty-state', state.driftProblem))
  }
  renderTracks()
  if (arcade) void arcade.fill(renderTracks)

  const fileInput = createLibraryFileInput(actions)
  frame.body.append(libraryContent, pager, fileInput)
  appendTrackLibraryFooter(frame, mode, actions, fileInput)
  return frame.overlay
}

function matchingEntries(tracks: readonly Track[], discipline: TrackLibraryViewState['discipline'], filters: LibraryTrackFilters) {
  const matches = tracks.filter(track => {
    if (discipline === 'drift' && !track.drift) return false
    if (discipline === 'race' && track.drift) return false
    return matchesTrackLibraryFilters(track, filters)
  })
  return orderLibraryTracks(matches, filters.favorites)
}

function renderLibraryTracks(cardContext: TrackCardContext, controls: ReturnType<typeof createTrackLibraryControls>, libraryTracks: readonly Track[], refresh: () => void): void {
  const { favorites, list, ghostTime: ghostTimeFor } = cardContext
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
  const filteredTracks = matchingEntries(libraryTracks, view.discipline, filters)
  const pageSize = 32
  const pageCount = Math.max(1, Math.ceil(filteredTracks.length / pageSize))
  view.page = Math.min(view.page, pageCount - 1)
  const tracks = filteredTracks.slice(view.page * pageSize, (view.page + 1) * pageSize)
  list.replaceChildren()
  count.textContent = filteredTracks.length
    ? `${view.page * pageSize + 1}–${view.page * pageSize + tracks.length} of ${filteredTracks.length}`
    : '0 tracks'
  list.dataset.page = String(view.page)
  previousPage.disabled = view.page === 0
  nextPage.disabled = view.page >= pageCount - 1
  pageLabel.textContent = `${view.page + 1} / ${pageCount}`
  pager.hidden = filteredTracks.length <= pageSize
  if (tracks.length === 0) {
    list.append(element('p', 'empty-state', libraryTracks.length ? 'No tracks match these filters.' : 'No tracks saved yet.'))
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
