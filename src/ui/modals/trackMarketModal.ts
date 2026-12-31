import type { Friend } from '@/domain/progression/friends'
import type { MarketplaceImportRequest } from '@/application/library/trackLibraryTransactions'
import type { CloudProgressPort, PublicTrackListing, PublicTrackVote } from '@/application/progression/cloudProgress'
import { element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { accountMessage, statusLine, marketAccountScope, createMarketOperations } from './trackMarketOperations'
import { MarketSafety } from './trackMarketSafety'
import { createMarketCard } from './trackMarketCard'
import { MarketCatalog } from './trackMarketCatalog'
import { createMarketToolbar } from './trackMarketToolbar'

export function createTrackMarketModal(client: CloudProgressPort | undefined, close: () => void,
  importCopy: (request: MarketplaceImportRequest) => Promise<void>, challengeCreator?: (friend: Friend) => void): HTMLElement {
  const frame = createModalFrame('Discover', 'Community tracks', close,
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
  const { epoch, current } = marketAccountScope(frame.overlay, client, owner)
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
          status.textContent = 'Track updated. Review the refreshed listing before trying again.'
          return
        }
        const request = { content: downloaded.content, owner: accountId, epoch, isCurrent: current, shortCode: downloaded.shortCode }
        if (intent === 'race') {
          const publication = !downloaded.drift && marketClient.snapshot()?.rankedRacingAllowed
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

export { createTrackPublicationModal } from './trackPublicationModal'
