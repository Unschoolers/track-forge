import type { CloudProgressPort, PublicTrackListing, PublicTrackSort, PublicTrackVote } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { TrackValidationResult } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from './modalFrame'
import { createTrackCardCopy, createTrackPreview } from './trackPreview'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Track marketplace is unavailable.'
}

function accountMessage(client: CloudProgressPort | undefined): string {
  return client?.snapshot()?.userId ? 'Marketplace unavailable for this account. Check your connection and app version.'
    : 'Sign in under Options → Profile to access the marketplace.'
}

function statusLine(): HTMLParagraphElement {
  const status = element('p', 'market-status modal-subtitle')
  status.setAttribute('role', 'status')
  return status
}

export function createTrackMarketModal(client: CloudProgressPort | undefined, close: () => void,
  importCopy: (content: string) => void): HTMLElement {
  const frame = createModalFrame('Track marketplace', 'Discover community circuits and race their creator ghosts.', close,
    'track-library-modal track-market-modal')
  const owner = client?.snapshot()?.userId
  const status = statusLine()
  frame.footer.append(createMenuAction('Back', 'market-back', close))
  if (!owner || !client?.snapshot()?.trackBackupsAllowed || !client.listPublicTracks || !client.downloadPublicTrack) {
    status.textContent = accountMessage(client)
    frame.body.append(status)
    return frame.overlay
  }
  const marketClient = client
  const toolbar = createUiSurface('div', 'market-toolbar')
  const tabs = element('div', 'market-sort')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Sort public tracks')
  const list = element('div', 'track-list market-list')
  list.setAttribute('aria-label', 'Public tracks')
  let busy = false
  let sort: PublicTrackSort = 'top'
  let cursor: string | undefined
  let searchQuery = ''
  let pageIndex = 0
  let pageStarts: (string | undefined)[] = [undefined]
  const items: PublicTrackListing[] = []
  const current = () => frame.overlay.isConnected && client.snapshot()?.userId === owner && client.snapshot()?.trackBackupsAllowed === true
  const run = (operation: () => Promise<void>) => {
    if (busy || !current()) return
    busy = true
    status.textContent = 'Connecting…'
    render()
    void operation().catch((error: unknown) => { status.textContent = errorMessage(error) })
      .finally(() => { busy = false; if (current()) render() })
  }
  const load = async (next?: string) => {
    const page = await client.listPublicTracks!(next, sort, searchQuery)
    if (!current()) throw new Error('Account or screen changed.')
    items.splice(0, items.length, ...page.items)
    cursor = page.cursor
    status.textContent = items.length ? '' : cursor ? 'No tracks on this page. Tap Next to continue.' : searchQuery ? 'No circuits or creators match your search.' : 'No public tracks yet.'
  }
  const changeSort = (next: PublicTrackSort) => {
    if (busy || sort === next) return
    sort = next
    cursor = undefined
    pageIndex = 0
    pageStarts = [undefined]
    items.length = 0
    run(() => load())
  }
  const top = button('Top', 'market-sort-top', () => changeSort('top'), 'setup-choice')
  const latest = button('New', 'market-sort-new', () => changeSort('new'), 'setup-choice')
  tabs.append(top, latest)
  const refresh = createMenuAction('Refresh', 'market-list', () => run(async () => {
    await load()
    pageIndex = 0
    pageStarts = [undefined]
  }))
  const pageLabel = element('span', 'market-page-label')
  const previous = createMenuAction('Previous', 'market-previous', () => run(async () => {
    if (pageIndex === 0) return
    await load(pageStarts[pageIndex - 1])
    pageIndex--
    frame.body.scrollTop = 0
  }))
  const more = createMenuAction('Next', 'market-more', () => run(async () => {
    if (!cursor) return
    const next = cursor
    await load(next)
    pageStarts = [...pageStarts.slice(0, pageIndex + 1), next]
    pageIndex++
    frame.body.scrollTop = 0
  }))
  const pagination = createUiSurface('nav', 'market-pagination')
  pagination.setAttribute('aria-label', 'Marketplace pages')
  pagination.append(previous, pageLabel, more)
  const search = element('input', 'track-library-search')
  search.type = 'search'
  search.id = 'market-search'
  search.dataset.action = 'market-search-input'
  search.placeholder = 'Search circuits or creators'
  search.setAttribute('aria-label', 'Search public tracks')
  search.maxLength = 128
  search.hidden = true
  const applySearch = () => {
    if (busy || !current()) return
    const next = search.value.trim()
    if (searchQuery === next) return
    searchQuery = next
    cursor = undefined
    pageIndex = 0
    pageStarts = [undefined]
    items.length = 0
    run(() => load())
  }
  const searchToggle = iconAction('Search circuits', 'search', 'market-search-toggle', () => {
    if (busy) return
    search.hidden = !search.hidden
    updateSearchToggle()
    if (!search.hidden) search.focus()
    else {
      search.value = ''
      applySearch()
      searchToggle.focus()
    }
  }, 'track-library-search-toggle')
  const updateSearchToggle = () => {
    const label = search.hidden ? 'Search circuits' : 'Close search'
    searchToggle.setAttribute('aria-expanded', String(!search.hidden))
    searchRow.hidden = search.hidden
    searchToggle.setAttribute('aria-label', label)
    searchToggle.title = label
  }
  searchToggle.setAttribute('aria-controls', search.id)
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      applySearch()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      searchToggle.click()
    }
  })
  search.addEventListener('search', applySearch)
  search.addEventListener('change', applySearch)
  const searchSubmit = createMenuAction('Search', 'market-search-submit', applySearch)
  searchSubmit.classList.add('market-search-submit')
  const searchRow = element('div', 'market-search-row')
  searchRow.append(search, searchSubmit)
  updateSearchToggle()
  toolbar.append(tabs, refresh, searchToggle, searchRow)
  frame.body.append(toolbar, status, list, pagination)
  function render(): void {
    search.disabled = busy
    searchToggle.disabled = busy
    searchSubmit.disabled = busy
    searchRow.hidden = search.hidden
    for (const [control, key] of [[top, 'top'], [latest, 'new']] as const) {
      control.classList.toggle('active', sort === key)
      control.setAttribute('aria-pressed', String(sort === key))
      control.disabled = busy
    }
    refresh.disabled = busy
    pagination.hidden = pageIndex === 0 && !cursor
    previous.disabled = busy || pageIndex === 0
    more.disabled = busy || !cursor
    pageLabel.textContent = 'Page ' + (pageIndex + 1)
    list.replaceChildren()
    for (const item of items) {
      const row = createUiSurface('article', 'track-card market-card')
      const details = createUiSurface('div', 'track-card-select market-card-content', 'dense')
      const preview = item.preview ? createTrackPreview(item.preview, undefined, item.preview.environmentId)
        : element('span', 'track-preview market-preview-unavailable', 'Preview unavailable')
      const copy = createTrackCardCopy(item.name, item.author, item.preview?.environmentId)
      copy.append(element('span', 'track-card-creator', item.isOwner ? 'Your publication' : 'Creator ghost · Read-only'))
      details.append(preview, copy)
      const actions = element('div', 'market-track-actions')
      const votes = element('div', 'market-votes')
      votes.setAttribute('role', 'group')
      votes.setAttribute('aria-label', 'Vote for ' + item.name)
      for (const [label, value] of [['↑', 1], ['↓', -1]] as const) {
        const control = button(label, 'market-vote-' + (value === 1 ? 'up-' : 'down-') + item.trackId, () => run(async () => {
          const next: PublicTrackVote = item.myVote === value ? 0 : value
          const updated = await marketClient.votePublicTrack!(item.trackId, item.revision, next)
          if (!current()) throw new Error('Account or screen changed.')
          const index = items.findIndex(candidate => candidate.trackId === updated.trackId)
          if (index >= 0) items[index] = updated
          // Top is server-ranked, not a client sort of a partially loaded page.
          if (sort === 'top') {
            await load()
            pageIndex = 0
            pageStarts = [undefined]
          }
          else status.textContent = ''
        }), 'setup-choice market-vote')
        control.setAttribute('aria-label', (value === 1 ? 'Upvote ' : 'Downvote ') + item.name)
        control.setAttribute('aria-pressed', String(item.myVote === value))
        control.classList.toggle('active', item.myVote === value)
        control.disabled = busy || item.isOwner || !marketClient.votePublicTrack
        if (value === -1) {
          const score = element('span', 'market-score', String(item.score))
          score.setAttribute('aria-label', 'Score ' + item.score)
          votes.append(score)
        }
        votes.append(control)
      }
      actions.append(votes)
      if (!item.isOwner) {
        const download = createMenuAction('Download', 'market-download-' + item.trackId, () => run(async () => {
          const downloaded = await marketClient.downloadPublicTrack!(item.trackId)
          if (!current()) throw new Error('Download cancelled because the account or screen changed.')
          if (downloaded.isOwner) throw new Error('You cannot download your own publication.')
          importCopy(downloaded.content)
          status.textContent = 'Importing a read-only copy…'
        }))
        download.disabled = busy
        actions.append(download)
      } else {
        actions.append(element('span', 'market-owned-label', 'Published by you'))
      }
      row.append(details, actions)
      list.append(row)
    }
  }
  render()
  queueMicrotask(() => run(() => load()))
  return frame.overlay
}

export function createTrackPublicationModal(client: CloudProgressPort | undefined, track: Track, close: () => void,
  ghost: CreatorGhostChallenge | undefined, validation: TrackValidationResult): HTMLElement {
  const frame = createModalFrame('Publish track', track.name, close, 'track-publication-modal')
  const status = statusLine()
  const owner = client?.snapshot()?.userId
  frame.footer.append(createMenuAction('Back', 'publication-back', close))
  if (isSharedTrack(track) || isSeededTrack(track)) {
    status.textContent = 'Only your own tracks can be published.'
    frame.body.append(status)
    return frame.overlay
  }
  if (!owner || !client?.snapshot()?.trackBackupsAllowed || !client.findPublicTrack || !client.publishPublicTrack || !client.unpublishPublicTrack) {
    status.textContent = accountMessage(client)
    frame.body.append(status)
    return frame.overlay
  }
  const info = createUiSurface('section', 'market-publication-info')
  const state = element('h3', 'market-track-title', 'Publication status')
  info.append(state, element('p', 'modal-subtitle', 'Publishing makes a signed read-only copy of this track and its creator ghost available to the community.'))
  const requirement = !validation.ready ? validation.message : !ghost ? 'Complete a race on this track to save a creator ghost before publishing.' : ''
  if (requirement) info.append(element('p', 'market-requirement', requirement))
  let published: PublicTrackListing | null = null
  let loaded = false
  let busy = false
  const current = () => frame.overlay.isConnected && client.snapshot()?.userId === owner && client.snapshot()?.trackBackupsAllowed === true
  const run = (operation: () => Promise<void>) => {
    if (busy || !current()) return
    busy = true
    status.textContent = 'Connecting…'
    render()
    void operation().catch((error: unknown) => { status.textContent = errorMessage(error) })
      .finally(() => { busy = false; if (current()) render() })
  }
  const load = async () => {
    const item = await client.findPublicTrack!(track.id)
    if (!current()) throw new Error('Account or screen changed.')
    published = item
    loaded = true
    status.textContent = ''
  }
  const refresh = createMenuAction('Retry status', 'publication-refresh', () => run(load))
  const publish = createMenuAction('Publish track', 'publication-publish', () => run(async () => {
    if (!loaded || requirement || !ghost) return
    const content = await serializeSharedTrack(track, ghost)
    if (!current()) throw new Error('Account or screen changed.')
    const item = await client.publishPublicTrack!(track.id, content)
    if (!current()) throw new Error('Account or screen changed.')
    published = item
    status.textContent = 'Published to the marketplace.'
  }), 'primary')
  const unpublish = button('Unpublish', 'publication-unpublish', () => run(async () => {
    if (!published) return
    await client.unpublishPublicTrack!(published.trackId)
    if (!current()) throw new Error('Account or screen changed.')
    published = null
    status.textContent = 'Unpublished. Downloaded copies remain in other players’ libraries.'
  }), 'button button-danger')
  function render(): void {
    state.textContent = !loaded ? 'Checking publication' : published ? 'Published' : 'Not published'
    publish.textContent = published ? 'Update publication' : 'Publish track'
    publish.disabled = busy || !loaded || Boolean(requirement)
    unpublish.hidden = !published
    unpublish.disabled = busy
    refresh.hidden = loaded
    refresh.disabled = busy
  }
  frame.body.append(info, status, refresh, publish, unpublish)
  render()
  queueMicrotask(() => run(load))
  return frame.overlay
}
