import type { CloudProgressPort, PublicTrackListing } from '@/application/progression/cloudProgress'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { TrackValidationResult } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

/** Public listings are separate from private backups and import via the normal shared-track flow. */
export function createTrackMarketplacePanel(client: CloudProgressPort, tracks: readonly Track[],
  importCopy: (content: string) => void, getGhost: (track: Track) => CreatorGhostChallenge | undefined,
  validateRace: (track: Track) => TrackValidationResult): HTMLElement {
  const root = createUiSurface('section', 'quest-view')
  const owner = client.snapshot()?.userId
  const publishable = tracks.filter(track => !isSeededTrack(track) && !isSharedTrack(track))
  const details = element('details')
  details.append(element('summary', 'quest-period-title', 'Public track market'))
  const body = element('div', 'quest-view')
  const select = element('select', 'name-input')
  select.setAttribute('aria-label', 'Track to publish')
  for (const track of publishable) {
    const option = element('option', undefined, track.name)
    option.value = track.id
    select.append(option)
  }
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const list = element('div', 'quest-view')
  let busy = false
  let cursor: string | undefined
  const items: PublicTrackListing[] = []
  const current = () => Boolean(owner && client.snapshot()?.userId === owner && client.snapshot()?.trackBackupsAllowed)
  const run = (operation: () => Promise<void>) => {
    if (busy) return
    if (!current()) { status.textContent = 'Account changed. Reopen the track garage.'; return }
    busy = true
    status.textContent = 'Connecting…'
    render()
    void operation().catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Track market unavailable.'
    }).finally(() => { busy = false; render() })
  }
  const load = async (next?: string) => {
    const page = await client.listPublicTracks!(next)
    if (!current()) throw new Error('Account changed.')
    if (!next) items.length = 0
    for (const item of page.items) {
      const index = items.findIndex(existing => existing.trackId === item.trackId)
      if (index < 0) items.push(item)
      else items[index] = item
    }
    cursor = page.cursor
    status.textContent = items.length ? 'Public tracks loaded.' : 'No public tracks yet.'
  }
  const publish = createMenuAction('Publish selected track', 'market-publish', () => run(async () => {
    const track = publishable.find(item => item.id === select.value)
    if (!track) throw new Error('Select one of your tracks first.')
    const validation = validateRace(track)
    if (!validation.ready) throw new Error(validation.message)
    const ghost = getGhost(track)
    if (!ghost) throw new Error('Race this track first to save a ghost before publishing.')
    const content = await serializeSharedTrack(track, ghost)
    if (!current()) throw new Error('Account changed.')
    const item = await client.publishPublicTrack!(track.id, content)
    if (!current()) throw new Error('Account changed.')
    const index = items.findIndex(existing => existing.trackId === item.trackId)
    if (index >= 0) items.splice(index, 1)
    items.unshift(item)
    status.textContent = 'Published: ' + item.name
  }))
  const refresh = createMenuAction('Browse public tracks', 'market-list', () => run(() => load()))
  const more = createMenuAction('Load more tracks', 'market-more', () => run(() => load(cursor)))
  function render() {
    publish.disabled = busy || publishable.length === 0
    select.disabled = busy || publishable.length === 0
    refresh.disabled = busy
    more.disabled = busy
    more.hidden = !cursor
    list.replaceChildren()
    for (const item of items) {
      const row = element('div', 'quest-view')
      row.append(element('p', 'modal-subtitle', item.name + ' · by ' + item.author))
      const download = createMenuAction('Download to library', 'market-download-' + item.trackId, () => run(async () => {
        const downloaded = await client.downloadPublicTrack!(item.trackId)
        if (!root.isConnected || !current()) throw new Error('Download cancelled because the account or screen changed.')
        importCopy(downloaded.content)
        status.textContent = 'Track downloaded. Importing a read-only copy…'
      }))
      download.disabled = busy
      row.append(download)
      if (item.isOwner) {
        const unpublish = createMenuAction('Unpublish', 'market-unpublish-' + item.trackId, () => run(async () => {
          await client.unpublishPublicTrack!(item.trackId)
          if (!current()) throw new Error('Account changed.')
          const index = items.findIndex(existing => existing.trackId === item.trackId)
          if (index >= 0) items.splice(index, 1)
          status.textContent = 'Unpublished: ' + item.name
        }))
        unpublish.disabled = busy
        row.append(unpublish)
      }
      list.append(row)
    }
  }
  body.append(element('p', 'quest-reset', 'Publish a race-ready track with your saved ghost. Downloaded tracks are read-only; Save as creates an editable copy.'),
    select, publish, refresh, status, list, more)
  details.append(body)
  root.append(details)
  render()
  return root
}
