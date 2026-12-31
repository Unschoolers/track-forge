import type { DriftRules } from '@/domain/model'
import { validDriftRules } from '@/domain/race/driftRules'
import { decodeCatalogPreview, type TrackCatalogPreview } from '@/domain/track/catalogPreview'
import { createTrackCardCopy, createTrackPreview } from '@/ui/components/trackSummary'
import { button, createUiSurface, element } from '@/ui/dom'

export type CupTrackRequest = (body?: Record<string, unknown>) => Promise<unknown>
type Source = 'mine' | 'community'
interface Item { drift?: DriftRules | undefined; id: string; key: string; name: string; author: string; preview?: TrackCatalogPreview | undefined }
interface Selected { item: Item; content: string }

function decodeItem(value: unknown): Item {
  if (!value || typeof value !== 'object') throw new Error('Invalid track catalog item.')
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || typeof row.key !== 'string' || typeof row.name !== 'string' || typeof row.author !== 'string')
    throw new Error('Invalid track catalog item.')
  const drift = row.drift
  if (drift !== undefined && !validDriftRules(drift, 'circuit')) throw new Error('Invalid Drift track.')
  return { drift, id: row.id, key: row.key, name: row.name, author: row.author, preview: decodeCatalogPreview(row.preview) }
}

function decodePage(value: unknown) {
  const row = value as { items?: unknown; cursor?: unknown } | null
  if (!row || !Array.isArray(row.items) || (row.cursor !== undefined && typeof row.cursor !== 'string'))
    throw new Error('Invalid track catalog response.')
  return { items: row.items.map(decodeItem), cursor: row.cursor as string | undefined }
}

function itemCopy(item: Item) {
  const copy = createTrackCardCopy(item.name, (item.drift ? 'Drift · ' : 'Race · ') + item.author, item.preview?.environmentId)
  copy.classList.add('admin-cup-track-copy')
  return copy
}

function itemNodes(item: Item) {
  return [item.preview ? createTrackPreview(item.preview, undefined, item.preview.environmentId)
    : element('span', 'admin-muted', 'No preview'), itemCopy(item)]
}

function selectionFrom(value: unknown, expected: Item): Selected {
  const item = decodeItem(value)
  const row = value as { content?: unknown }
  if (item.id !== expected.id || item.key !== expected.key || typeof row.content !== 'string' || !row.content)
    throw new Error('Track revision changed. Refresh the catalog.')
  if (item.drift?.seconds !== expected.drift?.seconds || item.drift?.laps !== expected.drift?.laps)
    throw new Error('Track rules changed. Refresh the catalog.')
  return { item: expected, content: row.content }
}

function pickerFields() {
  const root = element('details', 'admin-cup-track-picker')
  const summary = element('summary', 'admin-announcement-input admin-cup-track-summary', 'Choose a track')
  const tabs = createUiSurface('div', 'admin-category admin-cup-track-tabs')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Track source')
  const form = element('form', 'admin-cup-track-search')
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'
  search.maxLength = 128
  search.placeholder = 'Search tracks'
  search.setAttribute('aria-label', 'Search tracks')
  const kind = element('select', 'admin-announcement-input')
  kind.setAttribute('aria-label', 'Filter tracks')
  for (const label of ['All', 'Race', 'Drift']) {
    const option = element('option', '', label)
    option.value = label.toLowerCase()
    kind.append(option)
  }
  const sort = element('select', 'admin-announcement-input')
  sort.setAttribute('aria-label', 'Community track sorting')
  for (const [value, label] of [['new', 'Newest'], ['top', 'Most popular']] as const) {
    const option = element('option', '', label)
    option.value = value
    sort.append(option)
  }
  const submit = button('Search', 'admin-cup-track-search', () => undefined, 'tf-menu-action')
  submit.type = 'submit'
  form.append(search, submit, kind, sort)
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const results = element('div', 'admin-cup-track-results')
  const pages = element('div', 'admin-actions')
  root.append(summary, tabs, form, status, results, pages)
  return { root, summary, tabs, form, search, kind, sort, submit, status, results, pages }
}

interface PickerState {
  source: Source
  selected?: Selected | undefined
  busy: boolean
  selecting: boolean
  loading: boolean
  loaded: boolean
  sequence: number
  cursor?: string | undefined
  currentPage?: string | undefined
  history: (string | undefined)[]
  query: string
}

function showSelection(summary: HTMLElement, selected?: Selected) {
  if (!selected) { summary.textContent = 'Choose a track'; return }
  summary.replaceChildren(...itemNodes(selected.item))
}

interface PickerContext {
  fields: ReturnType<typeof pickerFields>
  state: PickerState
  request: CupTrackRequest
  changed: () => void
  selected: () => void
  mine: HTMLButtonElement
  community: HTMLButtonElement
  prev: HTMLButtonElement
  next: HTMLButtonElement
}

function syncControls({ fields, state, mine, community, prev, next }: PickerContext) {
  const { sort, search, submit, results, summary } = fields
  const disabled = state.busy || state.selecting
  mine.setAttribute('aria-pressed', String(state.source === 'mine'))
  community.setAttribute('aria-pressed', String(state.source === 'community'))
  sort.hidden = state.source !== 'community'
  for (const control of [mine, community, search, fields.kind, sort, submit]) control.disabled = disabled
  prev.disabled = disabled || state.loading || !state.history.length
  next.disabled = disabled || state.loading || !state.cursor
  for (const control of results.querySelectorAll('button')) control.disabled = disabled || state.loading
  summary.setAttribute('aria-disabled', String(disabled))
}

function switchSource(context: PickerContext, source: Source) {
  const { state, fields } = context
  if (state.busy || state.selecting || state.source === source) return
  state.source = source
  fields.search.value = ''
  void loadPage(context)
}

type PageDirection = 'reset' | 'next' | 'previous'

function applyPage(context: PickerContext, page: ReturnType<typeof decodePage>, cursor: string | undefined, direction: PageDirection, query: string) {
  const { state, fields: { results, status } } = context
  if (direction === 'reset') state.history = []
  if (direction === 'next') state.history.push(state.currentPage)
  if (direction === 'previous') state.history.pop()
  state.loaded = true
  state.currentPage = cursor
  state.cursor = page.cursor
  state.query = query
  results.replaceChildren(...page.items.map(item => trackButton(context, item)))
  status.textContent = page.items.length ? `${page.items.length} tracks on this page` :
    page.cursor ? 'No matching tracks on this page. Continue to the next page.' : 'No matching tracks on this page.'
}

async function loadPage(context: PickerContext, cursor?: string, direction: PageDirection = 'reset') {
  const { state, fields: { search, sort, status, results }, request } = context
  if (state.busy || state.selecting) return
  const ticket = ++state.sequence
  state.loading = true
  const q = direction === 'reset' ? search.value.trim() : state.query
  status.textContent = 'Loading tracks…'
  syncControls(context)
  try {
    const page = decodePage(await request({ action: 'track-list', kind: context.fields.kind.value, source: state.source, q,
      ...(cursor ? { cursor } : {}), ...(state.source === 'community' ? { sort: sort.value } : {}) }))
    if (ticket === state.sequence) applyPage(context, page, cursor, direction, q)
  } catch (error) {
    if (ticket !== state.sequence) return
    results.replaceChildren()
    state.loaded = false
    state.cursor = undefined
    state.history = []
    status.textContent = error instanceof Error ? error.message : 'Track catalog unavailable. Search to retry.'
  } finally {
    if (ticket === state.sequence) { state.loading = false; syncControls(context) }
  }
}

function trackButton(context: PickerContext, item: Item) {
  const control = button('', 'admin-cup-track-select', () => { void chooseTrack(context, item) }, 'tf-menu-action admin-cup-track-option')
  control.append(...itemNodes(item))
  return control
}

async function chooseTrack(context: PickerContext, item: Item) {
  const { state, fields: { root, summary, status }, request, changed, selected } = context
  if (state.busy || state.selecting || state.loading) return
  const ticket = ++state.sequence
  state.selecting = true
  changed()
  status.textContent = 'Validating selected track…'
  syncControls(context)
  try {
    const choice = selectionFrom(await request({ action: 'track-select', ...(item.drift ? { kind: 'drift' } : {}), source: state.source, id: item.id, key: item.key }), item)
    if (ticket !== state.sequence) return
    state.selected = choice
    showSelection(summary, choice)
    selected()
    changed()
    root.open = false
    summary.focus()
    status.textContent = 'Track selected.'
  } catch (error) {
    if (ticket === state.sequence) {
      const message = error instanceof Error ? error.message : 'Track selection failed.'
      status.textContent = state.selected ? `${message} Previous track remains selected.` : message
    }
  } finally {
    if (ticket === state.sequence) { state.selecting = false; syncControls(context) }
  }
}

function clearSelection(context: PickerContext) {
  const { state, fields: { summary, results, status } } = context
  state.sequence++
  state.selected = undefined
  state.selecting = false
  state.loading = false
  state.loaded = false
  state.cursor = undefined
  state.currentPage = undefined
  state.history = []
  results.replaceChildren()
  status.textContent = ''
  showSelection(summary)
  syncControls(context)
}

export function createCupTrackPicker(request: CupTrackRequest, changed: () => void, selected: () => void) {
  const fields = pickerFields()
  const { root, summary, tabs, form, sort, pages } = fields
  const state: PickerState = { source: 'mine', busy: false, selecting: false, loading: false, loaded: false, sequence: 0, history: [], query: '' }
  const mine = button('My Tracks', 'admin-cup-track-mine', () => switchSource(context, 'mine'), 'tf-menu-action')
  const community = button('Published', 'admin-cup-track-community', () => switchSource(context, 'community'), 'tf-menu-action')
  const prev = button('Previous', 'admin-cup-track-previous', () => {
    if (state.history.length) void loadPage(context, state.history.at(-1), 'previous')
  }, 'tf-menu-action')
  const next = button('Next', 'admin-cup-track-next', () => {
    if (state.cursor) void loadPage(context, state.cursor, 'next')
  }, 'tf-menu-action')
  const context: PickerContext = { fields, state, request, changed, selected, mine, community, prev, next }
  tabs.append(mine, community)
  pages.append(prev, next)
  form.addEventListener('submit', event => { event.preventDefault(); void loadPage(context) })
  fields.kind.addEventListener('change', () => { void loadPage(context) })
  sort.addEventListener('change', () => { void loadPage(context) })
  summary.addEventListener('click', event => { if (state.busy || state.selecting) event.preventDefault() })
  root.addEventListener('toggle', () => {
    if (root.open && !state.loading && !state.selecting && !state.loaded) void loadPage(context)
  })
  syncControls(context)
  return {
    root, summary, drift: () => state.selected?.item.drift, content: () => state.selected?.content, pending: () => state.selecting,
    clear: () => clearSelection(context),
    dispose() { state.sequence++ },
    setBusy(value: boolean) { state.busy = value; if (value) root.open = false; syncControls(context) },
  }
}
