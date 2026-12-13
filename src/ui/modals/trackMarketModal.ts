import type { Friend } from '@/domain/progression/friends'
import type { RankedPublication } from '@/application/race/rankedRaceFlow'
import { rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { createCommunityConsent } from '@/ui/components/communityConsent'
import { COMMUNITY_POLICY_VERSION, COMMUNITY_REPORT_REASONS, type BlockedCreator, type CommunityReportKind } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort, PublicTrackFilters, PublicTrackListing, PublicTrackSort, PublicTrackVote } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { TrackValidationResult } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { classifyGhostDuration, isTrackTag, TRACK_TAGS } from '@/domain/track/trackDiscovery'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'
import { createTrackSummary } from '@/ui/components/trackSummary'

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

function formatGhostTime(seconds: number): string {
  const durationClass = classifyGhostDuration(seconds)
  return durationClass === 'unknown' ? 'Time unavailable' : formatRaceTime(seconds) + ' · ' + durationClass
}

function normalizeSearch(value: string): string {
  const trimmed = value.trim()
  return /^[#]?[0-9a-z]{5}$/i.test(trimmed) ? trimmed.replace(/^#/, '').toUpperCase() : trimmed
}

export function createTrackMarketModal(client: CloudProgressPort | undefined, close: () => void,
  importCopy: (content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, shortCode?: string, intent?: 'race', publication?: RankedPublication) => Promise<void>, challengeCreator?: (friend: Friend) => void): HTMLElement {
  const frame = createModalFrame('Discover', 'Community circuits', close,
    'track-library-modal track-market-modal')
  const owner = client?.snapshot()?.userId
  const status = statusLine()
  if (!owner || !client?.snapshot()?.trackBackupsAllowed || !client.listPublicTracks || !client.downloadPublicTrack) {
    status.textContent = accountMessage(client)
    frame.body.append(status)
    return frame.overlay
  }
  const accountId = owner
  const marketClient = client
  const listPublicTracks = client.listPublicTracks.bind(client)
  const downloadPublicTrack = client.downloadPublicTrack.bind(client)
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
  let filters: PublicTrackFilters = {}
  let creator: Pick<PublicTrackListing, 'trackId' | 'author'> | undefined
  let pageIndex = 0
  let pageStarts: (string | undefined)[] = [undefined]
  let safetyItem: string | undefined
  let reportKind: CommunityReportKind | undefined
  let moderationExpanded = false
  let creatorFriend: Friend | null | undefined
  const canUseFriends = () => marketClient.snapshot()?.friendsAllowed === true && Boolean(marketClient.creatorFriend && marketClient.actOnFriend)
  let blockedCreators: readonly BlockedCreator[] | undefined
  const blockedPanel = createUiSurface('section', 'market-safety-panel')
  blockedPanel.setAttribute('aria-label', 'Blocked creators')
  const items: PublicTrackListing[] = []
  const epoch = client.accountEpoch?.()
  const current = () => frame.overlay.isConnected && client.snapshot()?.userId === accountId &&
    client.snapshot()?.trackBackupsAllowed === true && client.accountEpoch?.() === epoch
  const run = (operation: (refreshCatalog: () => void) => Promise<void>, retainCatalog = false) => {
    if (busy || !current()) return
    busy = true
    status.textContent = 'Connecting…'
    const busyButtons = retainCatalog ? [...frame.overlay.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => !button.disabled && button.dataset.action !== 'close-dialog' && button.dataset.action !== 'market-back') : []
    if (retainCatalog) {
      for (const button of busyButtons) button.setAttribute('aria-disabled', 'true')
    } else render()
    let redraw = !retainCatalog
    void operation(() => { redraw = true }).catch((error: unknown) => { if (current()) status.textContent = errorMessage(error) })
      .finally(() => {
        busy = false
        if (!current()) return
        if (retainCatalog) busyButtons.forEach(button => { if (button.isConnected) button.removeAttribute('aria-disabled') })
        if (redraw) render()
      })
  }
  const load = async (next?: string) => {
    const page = await listPublicTracks(next, sort, searchQuery, { ...filters, ...(creator ? { creatorOf: creator.trackId } : {}) })
    if (!current()) throw new Error('Account or screen changed.')
    items.splice(0, items.length, ...page.items)
    cursor = page.cursor
    status.textContent = items.length ? '' : cursor ? 'No tracks on this page. Tap Next to continue.' : searchQuery ? 'No circuits or creators match your search.' : 'No public tracks yet.'
  }
  const changeCreator = (next: Pick<PublicTrackListing, 'trackId' | 'author'> | undefined) => {
    if (busy || !current()) return
    creator = next
    cursor = undefined
    pageIndex = 0
    pageStarts = [undefined]
    items.length = 0
    frame.body.scrollTop = 0
    run(() => load())
  }
  const clearCreator = createMenuAction('All creators', 'market-clear-creator', () => changeCreator(undefined))
  const creatorLabel = element('strong', 'market-creator-label')
  const creatorScope = element('div', 'market-creator-scope')
  creatorScope.append(creatorLabel, clearCreator)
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
  const refresh = iconAction('Refresh circuits', 'refresh', 'market-list', () => run(async () => {
    await load()
    pageIndex = 0
    pageStarts = [undefined]
  }), 'track-library-search-toggle')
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
  search.placeholder = 'Search name, creator, or code'
  search.setAttribute('aria-label', 'Search public tracks')
  search.maxLength = 128
  search.hidden = true
  const applySearch = () => {
    if (busy || !current()) return
    const next = normalizeSearch(search.value)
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
  const filterControls = element('div', 'market-filters')
  filterControls.id = 'market-filters'
  filterControls.hidden = true
  const filterToggle = iconAction('Filters', 'filter', 'market-filter-toggle', () => {
    if (busy) return
    filterControls.hidden = !filterControls.hidden
    filterToggle.setAttribute('aria-expanded', String(!filterControls.hidden))
  }, 'track-library-search-toggle market-filter-toggle')
  filterToggle.setAttribute('aria-controls', filterControls.id)
  filterToggle.setAttribute('aria-expanded', 'false')
  const environmentFilter = element('select', 'market-filter')
  environmentFilter.dataset.action = 'market-filter-environment'
  environmentFilter.setAttribute('aria-label', 'Filter by environment')
  for (const [value, label] of [['', 'All environments'], ['grass', 'Grass'], ['cityscape', 'Cityscape'], ['desert', 'Desert'], ['kids-room', 'Kids’ Room']] as const) {
    const option = element('option', '', label)
    option.value = value
    environmentFilter.append(option)
  }
  const durationFilter = element('select', 'market-filter')
  durationFilter.dataset.action = 'market-filter-duration'
  durationFilter.setAttribute('aria-label', 'Filter by creator ghost time')
  for (const [value, label] of [['', 'Any ghost time'], ['short', 'Short · under 60 sec'], ['medium', 'Medium · 60–180 sec'], ['long', 'Long · over 180 sec']] as const) {
    const option = element('option', '', label)
    option.value = value
    durationFilter.append(option)
  }
  const tagFilter = element('details', 'market-tag-filter')
  const tagSummary = element('summary', '', 'Any tag')
  tagFilter.append(tagSummary)
  const tagOptions = element('div', 'market-tag-options')
  const selectedTags = new Set<string>()
  for (const tag of TRACK_TAGS) {
    const label = element('label', 'market-tag-option')
    const checkbox = element('input')
    checkbox.type = 'checkbox'
    checkbox.value = tag.id
    checkbox.dataset.action = 'market-filter-tag-' + tag.id
    label.append(checkbox, element('span', '', tag.label))
    tagOptions.append(label)
  }
  tagFilter.append(tagOptions)
  const syncTagControls = () => {
    tagSummary.textContent = selectedTags.size ? 'Tags · ' + selectedTags.size : 'Any tag'
    tagOptions.querySelectorAll<HTMLInputElement>('input').forEach(input => {
      input.disabled = busy || (!input.checked && selectedTags.size >= 3)
    })
  }
  const applyFilters = () => {
    if (busy || !current()) return
    const duration = durationFilter.value
    const tags = [...selectedTags].filter(isTrackTag)
    const next: PublicTrackFilters = {
      ...(environmentFilter.value ? { environment: environmentFilter.value } : {}),
      ...(duration === 'short' || duration === 'medium' || duration === 'long' ? { duration } : {}),
      ...(tags.length ? { tag: tags } : {}),
    }
    if (JSON.stringify(filters) === JSON.stringify(next)) return
    filters = next
    const active = Object.keys(filters).length > 0
    filterToggle.classList.toggle('active', active)
    filterToggle.setAttribute('aria-label', active ? 'Filters active' : 'Filters')
    cursor = undefined
    pageIndex = 0
    pageStarts = [undefined]
    items.length = 0
    run(() => load())
  }
  environmentFilter.addEventListener('change', applyFilters)
  durationFilter.addEventListener('change', applyFilters)
  tagOptions.addEventListener('change', event => {
    const checkbox = event.target
    if (!(checkbox instanceof HTMLInputElement)) return
    if (checkbox.checked && selectedTags.size >= 3) { checkbox.checked = false; return }
    if (isTrackTag(checkbox.value)) {
      checkbox.checked ? selectedTags.add(checkbox.value) : selectedTags.delete(checkbox.value)
      syncTagControls()
      applyFilters()
    }
  })
  filterControls.append(environmentFilter, durationFilter, tagFilter)
  const manageBlocked = createMenuAction('Blocked creators', 'market-blocked-creators', () => {
    if (busy) return
    if (blockedCreators) { blockedCreators = undefined; render(); return }
    run(async () => {
      if (!marketClient.listBlockedCreators) throw new Error('Blocked creators unavailable.')
      blockedCreators = await marketClient.listBlockedCreators()
      status.textContent = ''
    })
  })
  toolbar.append(tabs, refresh, searchToggle, filterToggle, searchRow, filterControls)
  frame.body.append(toolbar, creatorScope, status, list, pagination)
  // Block management is secondary to browsing, but remains available even on an empty catalog.
  if (marketClient.listBlockedCreators && marketClient.unblockPublicCreator) {
    const safety = element('details', 'market-community-safety')
    safety.append(element('summary', 'market-community-summary', 'Community safety'), manageBlocked, blockedPanel)
    frame.body.append(safety)
  }
  function creatorActions(item: PublicTrackListing, group: HTMLElement): void {
    if (canUseFriends()) {
      const friend = creatorFriend
      const label = friend === undefined ? 'Check friendship' : friend === null ? 'Add friend' :
        friend.state === 'incoming' ? 'Accept request' : friend.state === 'outgoing' ? 'Request sent' : 'Already friends'
      const action = createMenuAction(label, 'market-friend-' + item.trackId, () => run(async () => {
        if (!marketClient.actOnFriend || !marketClient.creatorFriend) throw new Error('Friend actions unavailable.')
        if (friend?.state === 'incoming') await marketClient.actOnFriend(friend.id, 'accept')
        creatorFriend = await marketClient.creatorFriend(item.trackId, friend === null)
        status.textContent = creatorFriend?.state === 'outgoing' ? 'Friend request sent.' : ''
      }))
      action.disabled = busy || friend?.state === 'outgoing' || friend?.state === 'accepted'
      group.append(action)
      if (friend?.state === 'accepted' && marketClient.snapshot()?.trackChallengesAllowed) {
        const challenge = createMenuAction('Challenge creator', 'market-challenge-' + item.trackId, () => {
          if (!busy && current()) challengeCreator?.(friend)
        })
        challenge.disabled = busy || !challengeCreator
        group.append(challenge)
        if (!challengeCreator) group.append(element('p', 'modal-subtitle', 'Select a circuit with your saved ghost to send a challenge.'))
      }
    }
    if (!creator) {
      const more = createMenuAction('More circuits by creator', 'market-more-creator-' + item.trackId, () => changeCreator(item))
      more.disabled = busy
      group.append(more)
    }
  }
  function safetyControls(item: PublicTrackListing): HTMLElement {
    const group = element('div', 'market-safety-actions')
    const expanded = safetyItem === item.trackId
    const toggle = iconAction('Creator actions', 'more', 'market-safety-' + item.trackId, () => {
      if (busy || !current()) return
      safetyItem = expanded ? undefined : item.trackId
      reportKind = undefined
      moderationExpanded = false
      creatorFriend = undefined
      render()
      list.querySelector<HTMLElement>('[data-action="market-safety-' + item.trackId + '"]')?.focus()
      if (!expanded && canUseFriends()) run(async refreshCatalog => {
        if (!marketClient.creatorFriend) throw new Error('Creator friendship unavailable.')
        creatorFriend = await marketClient.creatorFriend(item.trackId)
        status.textContent = ''
        refreshCatalog()
      }, true)
    }, 'market-card-more')
    toggle.disabled = busy
    toggle.setAttribute('aria-expanded', String(expanded))
    group.append(toggle)
    group.classList.toggle('expanded', expanded)
    if (!expanded) return group
    creatorActions(item, group)
    if (marketClient.reportPublicTrack || marketClient.blockPublicCreator) {
      const moderation = createMenuAction('Report or block', 'market-moderation-' + item.trackId, () => {
        if (busy || !current()) return
        moderationExpanded = !moderationExpanded
        reportKind = undefined
        render()
        list.querySelector<HTMLElement>('[data-action="market-moderation-' + item.trackId + '"]')?.focus()
      })
      moderation.disabled = busy
      moderation.setAttribute('aria-expanded', String(moderationExpanded))
      group.append(moderation)
    }
    if (!moderationExpanded) return group
    if (marketClient.reportPublicTrack) {
      for (const kind of ['track', 'creator'] as const) {
        const choose = createMenuAction(kind === 'track' ? 'Report track' : 'Report creator', 'market-report-' + kind + '-' + item.trackId, () => {
          reportKind = kind
          render()
          list.querySelector<HTMLElement>('[data-action="market-report-reason-' + item.trackId + '"]')?.focus()
        })
        choose.disabled = busy
        choose.setAttribute('aria-pressed', String(reportKind === kind))
        group.append(choose)
      }
      if (reportKind) {
        const kind = reportKind
        const reason = element('select', 'market-report-reason')
        reason.dataset.action = 'market-report-reason-' + item.trackId
        reason.setAttribute('aria-label', 'Reason for reporting ' + item.name)
        for (const [code, label] of COMMUNITY_REPORT_REASONS) {
          const option = element('option', '', label)
          option.value = code
          reason.append(option)
        }
        const send = createMenuAction('Send report', 'market-report-send-' + item.trackId, () => {
          const code = COMMUNITY_REPORT_REASONS.find(([value]) => value === reason.value)?.[0]
          if (!code) return
          run(async () => {
            if (!marketClient.reportPublicTrack) throw new Error('Track reporting unavailable.')
            await marketClient.reportPublicTrack(item.trackId, item.revision, kind, code)
            safetyItem = undefined
            reportKind = undefined
            status.textContent = 'Report sent for review.'
          })
        })
        reason.disabled = busy
        send.disabled = busy
        group.append(reason, send)
      }
    }
    if (marketClient.blockPublicCreator) {
      const block = createMenuAction('Block creator', 'market-block-' + item.trackId, () => run(async () => {
        if (!marketClient.blockPublicCreator) throw new Error('Creator blocking unavailable.')
        await marketClient.blockPublicCreator(item.trackId)
        items.length = 0
        safetyItem = undefined
        reportKind = undefined
        pageIndex = 0
        pageStarts = [undefined]
        await load()
        if (blockedCreators && marketClient.listBlockedCreators) blockedCreators = await marketClient.listBlockedCreators()
        status.textContent = 'Creator blocked. Open Community safety below the tracks to unblock.'
      }))
      block.disabled = busy
      group.append(block)
    }
    return group
  }
  function render(): void {
    creatorScope.hidden = !creator
    creatorLabel.textContent = creator ? 'Circuits by ' + creator.author : ''
    clearCreator.disabled = busy
    search.disabled = busy
    searchToggle.disabled = busy
    searchSubmit.disabled = busy
    environmentFilter.disabled = busy
    durationFilter.disabled = busy
    tagFilter.querySelectorAll<HTMLInputElement>('input').forEach(input => { input.disabled = busy || (!input.checked && selectedTags.size >= 3) })
    searchRow.hidden = search.hidden
    for (const [control, key] of [[top, 'top'], [latest, 'new']] as const) {
      control.classList.toggle('active', sort === key)
      control.setAttribute('aria-pressed', String(sort === key))
      control.disabled = busy
    }
    refresh.disabled = filterToggle.disabled = busy
    manageBlocked.disabled = busy
    manageBlocked.setAttribute('aria-expanded', String(Boolean(blockedCreators)))
    blockedPanel.hidden = !blockedCreators
    blockedPanel.replaceChildren()
    if (blockedCreators) {
      blockedPanel.append(element('h3', 'market-track-title', 'Blocked creators'))
      if (!blockedCreators.length) blockedPanel.append(element('p', 'modal-subtitle', 'No blocked creators.'))
      for (const creator of blockedCreators) {
        const unblock = createMenuAction('Unblock ' + creator.name, 'market-unblock-' + creator.key, () => run(async () => {
          if (!marketClient.unblockPublicCreator || !marketClient.listBlockedCreators) throw new Error('Blocked creators unavailable.')
          await marketClient.unblockPublicCreator(creator.key)
          blockedCreators = await marketClient.listBlockedCreators()
          pageIndex = 0
          pageStarts = [undefined]
          await load()
          status.textContent = 'Creator unblocked.'
        }))
        unblock.disabled = busy
        blockedPanel.append(unblock)
      }
    }
    pagination.hidden = pageIndex === 0 && !cursor
    previous.disabled = busy || pageIndex === 0
    more.disabled = busy || !cursor
    pageLabel.textContent = 'Page ' + (pageIndex + 1)
    renderCards()
  }
  function importAction(item: PublicTrackListing, intent: 'race' | 'save'): HTMLButtonElement {
    const invoke = () => run(async refreshCatalog => {
        const downloaded = await downloadPublicTrack(item.trackId)
        if (!current()) throw new Error('Download cancelled because the account or screen changed.')
        if (downloaded.isOwner) throw new Error('You cannot download your own publication.')
        if (downloaded.revision !== item.revision) {
          await load()
          pageIndex = 0
          pageStarts = [undefined]
          frame.body.scrollTop = 0
          refreshCatalog()
          status.textContent = 'Circuit updated. Review the refreshed listing before trying again.'
          return
        }
        if (intent === 'race') {
          if (marketClient.snapshot()?.rankedRacingAllowed) {
            await importCopy(downloaded.content, accountId, epoch, current, downloaded.shortCode, 'race',
              { trackId: downloaded.trackId, revision: downloaded.revision })
          } else await importCopy(downloaded.content, accountId, epoch, current, downloaded.shortCode, 'race')
        } else {
          await importCopy(downloaded.content, accountId, epoch, current, downloaded.shortCode)
          if (current()) status.textContent = 'Imported a read-only copy to your library.'
        }
      }, true)
    const action = intent === 'race'
      ? createMenuAction('Race', 'market-race-' + item.trackId, invoke, 'primary')
      : iconAction('Save to library', 'bookmark', 'market-download-' + item.trackId, invoke, 'market-card-save')
    action.disabled = busy
    action.setAttribute('aria-label', (intent === 'race' ? 'Race ' : 'Save to library: ') + item.name)
    return action
  }
  function canShowCardSafety(): boolean {
    return Boolean(!creator || canUseFriends() || marketClient.reportPublicTrack || marketClient.blockPublicCreator)
  }
  function createMarketSummary(item: PublicTrackListing): HTMLElement {
    const creatorAction = !creator ? button(item.author, 'market-creator-' + item.trackId, () => changeCreator(item), 'market-creator-link') : undefined
    if (creatorAction) {
      creatorAction.setAttribute('aria-label', 'More circuits by ' + item.author)
      creatorAction.disabled = busy
      creatorAction.title = item.author
    }
    const summary = createTrackSummary({ ...(item.preview ? { path: item.preview, environmentId: item.preview.environmentId } : {}), title: item.name, author: item.author,
      ...(item.ghostTime !== undefined ? { ghostTime: 'Ghost · ' + formatGhostTime(item.ghostTime), ghostClass: 'market-ghost-time' } : {}),
      ...(creatorAction ? { authorAction: creatorAction } : {}) })
    const identityMeta = element('span', 'market-identity-meta')
    const ghost = summary.copy.querySelector('.market-ghost-time')
    if (item.shortCode) identityMeta.append(element('span', 'market-track-code', '#' + item.shortCode))
    if (ghost) {
      ghost.textContent = ghost.textContent?.replace(/^Ghost · /, '') ?? ''
      identityMeta.append(ghost)
    }
    if (identityMeta.childElementCount) summary.copy.append(identityMeta)
    if (item.tags?.length) {
      const metadata = element('details', 'market-track-metadata')
      metadata.append(element('summary', 'market-track-metadata-toggle', 'Track details'),
        element('span', 'market-track-tags', item.tags.map(tag => TRACK_TAGS.find(candidate => candidate.id === tag)?.label ?? tag).join(' · ')))
      summary.copy.append(metadata)
    }
    const content = createUiSurface('div', 'track-card-select market-card-content', 'dense')
    content.append(summary.preview, summary.copy)
    return content
  }
  function createMarketVotes(item: PublicTrackListing): HTMLElement {
    const votes = element('div', 'market-votes')
    votes.setAttribute('role', 'group')
    votes.setAttribute('aria-label', 'Vote for ' + item.name)
    for (const [label, value] of [['↑', 1], ['↓', -1]] as const) {
      const control = button(label, 'market-vote-' + (value === 1 ? 'up-' : 'down-') + item.trackId, () => run(async () => {
        const next: PublicTrackVote = item.myVote === value ? 0 : value
        if (!marketClient.votePublicTrack) throw new Error('Track voting unavailable.')
        const updated = await marketClient.votePublicTrack(item.trackId, item.revision, next)
        if (!current()) throw new Error('Account or screen changed.')
        const index = items.findIndex(candidate => candidate.trackId === updated.trackId)
        if (index >= 0) items[index] = updated
        // Top is server-ranked, not a client sort of a partially loaded page.
        if (sort === 'top') {
          await load()
          pageIndex = 0
          pageStarts = [undefined]
        } else status.textContent = ''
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
    return votes
  }
  function createMarketCard(item: PublicTrackListing): HTMLElement {
    const row = createUiSurface('article', 'track-card market-card')
    const actions = element('div', 'market-track-actions')
    if (item.isOwner) {
      actions.append(element('span', 'market-owned-label', 'Published by you · Score ' + item.score))
    } else {
      actions.append(importAction(item, 'race'), importAction(item, 'save'), createMarketVotes(item))
      if (canShowCardSafety()) {
        row.classList.add('market-card-with-safety')
        row.classList.toggle('market-card-expanded', safetyItem === item.trackId)
        actions.append(safetyControls(item))
      }
    }
    row.append(createMarketSummary(item), actions)
    return row
  }
  function renderCards(): void {
    list.replaceChildren(...items.map(createMarketCard))
  }
  render()
  queueMicrotask(() => run(() => load()))
  return frame.overlay
}

export function createTrackPublicationModal(client: CloudProgressPort | undefined, track: Track, close: () => void,
  ghost: CreatorGhostChallenge | undefined, validation: TrackValidationResult,
  onPublishedCode?: (shortCode: string) => void | Promise<void>): HTMLElement {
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
  const findPublicTrack = client.findPublicTrack.bind(client)
  const publishPublicTrack = client.publishPublicTrack.bind(client)
  const unpublishPublicTrack = client.unpublishPublicTrack.bind(client)
  const info = createUiSurface('section', 'market-publication-info')
  const state = element('h3', 'market-track-title', 'Publication status')
  info.append(state, element('p', 'modal-subtitle', 'Publishing makes a signed read-only copy of this track and its creator ghost available to the community.'))
  const requirement = !validation.ready ? validation.message : !ghost ? 'Complete a race on this track to save a creator ghost before publishing.' : ''
  if (requirement) info.append(element('p', 'market-requirement', requirement))
  const consent = createCommunityConsent(client, 'publication-accept-rules', render)
  info.append(consent.element)
  let published: PublicTrackListing | null = null
  let loaded = false
  let busy = false
  const epoch = client.accountEpoch?.()
  const current = () => frame.overlay.isConnected && client.snapshot()?.userId === owner && client.snapshot()?.trackBackupsAllowed === true && client.accountEpoch?.() === epoch
  const run = (operation: () => Promise<void>) => {
    if (busy || !current()) return
    busy = true
    status.textContent = 'Connecting…'
    render()
    void operation().catch((error: unknown) => { status.textContent = errorMessage(error) })
      .finally(() => { busy = false; if (current()) render() })
  }
  const load = async () => {
    const item = await findPublicTrack(track.id)
    if (!current()) throw new Error('Account or screen changed.')
    published = item
    if (item?.shortCode) await onPublishedCode?.(item.shortCode)
    loaded = true
    status.textContent = ''
  }
  const refresh = createMenuAction('Retry status', 'publication-refresh', () => run(load))
  const publish = createMenuAction('Publish track', 'publication-publish', () => run(async () => {
    if (!loaded || requirement || !ghost || !consent.allowsSubmit()) return
    await rememberCommunityPolicy(client)
    if (!current()) throw new Error('Account or screen changed.')
    const content = await serializeSharedTrack(track, ghost)
    if (!current()) throw new Error('Account or screen changed.')
    const listing = await publishPublicTrack(track.id, content, COMMUNITY_POLICY_VERSION)
    if (!current()) throw new Error('Account or screen changed.')
    if (listing.shortCode) status.textContent = 'Published · #' + listing.shortCode
    if (listing.shortCode) await onPublishedCode?.(listing.shortCode)
    close()
  }), 'primary')
  const unpublish = button('Unpublish', 'publication-unpublish', () => run(async () => {
    if (!published) return
    await unpublishPublicTrack(published.trackId)
    if (!current()) throw new Error('Account or screen changed.')
    published = null
    status.textContent = 'Unpublished. Downloaded copies remain in other players’ libraries.'
  }), 'button button-danger')
  function render(): void {
    state.textContent = !loaded ? 'Checking publication' : published ? 'Published' : 'Not published'
    publish.textContent = published ? 'Update publication' : 'Publish track'
    const disabled = busy || !loaded || Boolean(requirement)
    consent.refresh(disabled)
    publish.disabled = disabled || !consent.allowsSubmit()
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
