import type { Friend } from '@/domain/progression/friends'
import type { MarketplaceImportRequest } from '@/application/library/trackLibraryTransactions'
import { rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { createCommunityConsent } from '@/ui/components/communityConsent'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort, PublicTrackListing, PublicTrackVote } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { TrackValidationResult } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from './modalFrame'
import { createMarketOperations, errorMessage } from './trackMarketOperations'
import { MarketSafety } from './trackMarketSafety'
import { createMarketCard } from './trackMarketCard'
import { MarketCatalog } from './trackMarketCatalog'
import { createMarketToolbar } from './trackMarketToolbar'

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
  importCopy: (request: MarketplaceImportRequest) => Promise<void>, challengeCreator?: (friend: Friend) => void): HTMLElement {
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
  const list = element('div', 'track-list market-list')
  list.setAttribute('aria-label', 'Public tracks')
  const epoch = client.accountEpoch?.()
  const current = () => frame.overlay.isConnected && client.snapshot()?.userId === accountId &&
    client.snapshot()?.trackBackupsAllowed === true && client.accountEpoch?.() === epoch
  const { run, isBusy } = createMarketOperations(frame.overlay, status, current, render)
  const catalog = new MarketCatalog(listPublicTracks, current, status)
  const toolbar = createMarketToolbar({ frame, catalog, run, isBusy, current })
  const safety = new MarketSafety({
    client: marketClient, list, status, current, isBusy, run, render,
    isCreatorScoped: () => Boolean(catalog.creator), changeCreator: toolbar.changeCreator,
    clearItems: () => { catalog.items.length = 0 }, resetPages: () => catalog.resetPagination(), reload: () => catalog.load(), challengeCreator,
  })
  frame.body.append(toolbar.toolbar, toolbar.creatorScope, status, list, toolbar.pagination)
  safety.mount(frame.body)
  function render(): void {
    toolbar.update()
    safety.renderBlocked()
    renderCards()
  }
  function downloadItem(item: PublicTrackListing, intent: 'race' | 'save'): void {
    run(async refreshCatalog => {
        const downloaded = await downloadPublicTrack(item.trackId)
        if (!current()) throw new Error('Download cancelled because the account or screen changed.')
        if (downloaded.isOwner) throw new Error('You cannot download your own publication.')
        if (downloaded.revision !== item.revision) {
          await catalog.refresh()
          frame.body.scrollTop = 0
          refreshCatalog()
          status.textContent = 'Circuit updated. Review the refreshed listing before trying again.'
          return
        }
        const request = { content: downloaded.content, owner: accountId, epoch, isCurrent: current, shortCode: downloaded.shortCode }
        if (intent === 'race') {
          const publication = marketClient.snapshot()?.rankedRacingAllowed
            ? { trackId: downloaded.trackId, revision: downloaded.revision } : undefined
          await importCopy({ ...request, intent, ...(publication ? { publication } : {}) })
        } else {
          await importCopy(request)
          if (current()) status.textContent = 'Imported a read-only copy to your library.'
        }
      }, true)
  }
  function voteItem(item: PublicTrackListing, next: PublicTrackVote): void {
    run(async () => {
      if (!marketClient.votePublicTrack) throw new Error('Track voting unavailable.')
      const updated = await marketClient.votePublicTrack(item.trackId, item.revision, next)
      if (!current()) throw new Error('Account or screen changed.')
      await catalog.acceptVote(updated)
    })
  }
  function renderCards(): void {
    list.replaceChildren(...catalog.items.map(item => createMarketCard(item, {
      busy: isBusy(), changeCreator: catalog.creator ? undefined : toolbar.changeCreator, download: downloadItem,
      vote: marketClient.votePublicTrack ? voteItem : undefined,
      safety: safety.available() ? item => safety.controls(item) : undefined,
      expanded: safety.expanded(item.trackId),
    })))
  }
  render()
  queueMicrotask(() => run(() => catalog.load()))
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
    if (listing.shortCode) status.textContent = `Published · #${listing.shortCode}`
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
