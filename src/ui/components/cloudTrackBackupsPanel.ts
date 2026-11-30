import type { CloudProgressPort, CloudTrackRevision } from '@/application/progression/cloudProgress'
import type { Track } from '@/domain/model'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

/** Explicit private backups; no upload or local replacement occurs on opening this screen. */
export function createCloudTrackBackupsPanel(client: CloudProgressPort, tracks: readonly Track[],
  importCopy: (content: string) => void): HTMLElement {
  const root = element('section', 'quest-view')
  const owner = client.snapshot()?.userId
  const saved = tracks.filter(track => !isSeededTrack(track))
  const details = element('details')
  details.append(element('summary', 'quest-period-title', 'Cloud track backups'))
  const body = element('div', 'quest-view')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const select = element('select', 'name-input')
  select.setAttribute('aria-label', 'Track to back up')
  for (const track of saved) {
    const option = element('option', undefined, track.name)
    option.value = track.id
    select.append(option)
  }
  let busy = false
  let cursor: string | undefined
  const revisions: CloudTrackRevision[] = []
  const list = element('div', 'quest-view')
  const current = () => Boolean(owner && client.snapshot()?.userId === owner && client.snapshot()?.trackBackupsAllowed)
  const run = (operation: () => Promise<void>) => {
    if (busy) return
    if (!current()) { status.textContent = 'Account changed. Reopen the track library.'; return }
    busy = true
    status.textContent = 'Connecting…'
    render()
    void operation().catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Cloud track backup failed.'
    }).finally(() => { busy = false; render() })
  }
  const load = async (next?: string) => {
    const page = await client.listTrackBackups!(next)
    if (!current()) throw new Error('Account changed.')
    if (!next) revisions.length = 0
    for (const revision of page.items) {
      if (!revisions.some(item => item.trackId === revision.trackId && item.revision === revision.revision)) revisions.push(revision)
    }
    cursor = page.cursor
    status.textContent = revisions.length ? 'Private backups loaded.' : 'No cloud backups yet.'
  }
  const backup = createMenuAction('Back up selected track', 'cloud-track-backup', () => run(async () => {
    const track = saved.find(candidate => candidate.id === select.value)
    if (!track) throw new Error('Select a saved track first.')
    // Preserve signed originals/replies byte-for-byte, otherwise use deterministic local export.
    const content = track.signedChallengeSource ?? track.signedSource ?? serializeTrack(track).content
    const revision = await client.backupTrack!(content)
    if (!current()) throw new Error('Account changed.')
    if (!revisions.some(item => item.trackId === revision.trackId && item.revision === revision.revision)) revisions.unshift(revision)
    status.textContent = 'Private backup saved: ' + revision.name
  }))
  const refresh = createMenuAction('List cloud backups', 'cloud-track-list', () => run(() => load()))
  const more = createMenuAction('Load more backups', 'cloud-track-more', () => run(() => load(cursor)))
  function render(): void {
    backup.disabled = busy || saved.length === 0
    refresh.disabled = busy
    select.disabled = busy || saved.length === 0
    more.hidden = !cursor
    more.disabled = busy
    list.replaceChildren()
    for (const item of revisions) {
      const label = item.name + ' · ' + new Date(item.createdAt).toLocaleDateString()
      const control = createMenuAction('Restore copy · ' + label, 'cloud-track-restore-' + item.revision, () => run(async () => {
        const content = await client.restoreTrackBackup!(item.trackId, item.revision)
        if (!root.isConnected || !current()) throw new Error('Restore cancelled because the account or screen changed.')
        importCopy(content)
        status.textContent = 'Backup downloaded. Importing a separate copy…'
      }))
      control.disabled = busy
      list.append(control)
    }
  }
  body.append(element('p', 'quest-reset', 'Private revision backups. Restore imports a separate read-only original; Save as creates an editable copy. No public publishing or local overwrite.'),
    select, backup, refresh, status, list, more)
  details.append(body)
  root.append(details)
  render()
  return root
}
