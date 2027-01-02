import { adminDialogs } from '../adminDialog'
import { racerIdentity } from './racerIdentity'
import { CUP_CALENDAR_DAY_MS } from '@/domain/race/cupEarlyAdvance'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import type { StudioArtworkUsage, StudioLifecycleAction, StudioRigUsage } from '@/domain/contentStudio/catalogLifecycle'
import { createLayeredRigDraftStore } from '@/infrastructure/storage/layeredRigDraftStore'
import { element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { REVISION_PREFIX, type ArtworkRow } from './artworkInventory'
import type { RacerClient } from './racerClient'

type Target = StudioSummary | StudioRigUsage
interface Controls {
  client: RacerClient
  open(key: string): void
  dirty(): boolean
  refresh(): Promise<void>
}

function usageLabel(usage: StudioArtworkUsage) {
  if (!usage.racers.length) return 'No saved racer references.'
  return `Used by ${usage.racers.map(ref => {
    const cups = ref.cupWeeks.map(week => `Cup ${new Date(week * CUP_CALENDAR_DAY_MS).toISOString().split('T')[0]}`)
    return [ref.label, ref.state, racerIdentity(ref), ...cups].join(' · ')
  }).join(' / ')}`
}

const verbs = { archive: 'Archive', trash: 'Delete', restore: 'Restore' }
function confirmChange(row: ArtworkRow, target: Target, action: StudioLifecycleAction) {
  const subject = 'sourceSha256' in target ? 'Home rig only' : target.kind === 'avatar' ? 'avatar' : 'card art and its rig'
  const result = {
    archive: 'Hidden from new selections. Existing uses are preserved.',
    restore: 'Returns this version to the library.',
    trash: 'Moves this version to Trash. You can restore it later.',
  }
  return adminDialogs.confirm(`${verbs[action]} ${subject} for ${row.racer} · ${target.revision.slice(0, REVISION_PREFIX)}?\n${result[action]}`, verbs[action])
}

function lifecycleSubject(target: Target, usage: StudioArtworkUsage) {
  if ('sourceSha256' in target) return 'rig only'
  if (target.kind === 'avatar') return 'avatar'
  return usage.rigs.some(rig => !rig.lifecycle) ? 'art & rig' : 'art'
}

function changeButtons(target: Target, usage: StudioArtworkUsage, change: (action: StudioLifecycleAction) => void) {
  const actions = element('div', 'art-buttons')
  const noun = lifecycleSubject(target, usage)
  function add(action: StudioLifecycleAction) {
    const label = `${verbs[action]} ${noun}`
    actions.append(createMenuAction(label, `art-${action}`, () => change(action)))
  }
  add(target.lifecycle ? 'restore' : 'archive')
  if (target.lifecycle !== 'trashed' && usage.canTrash) add('trash')
  return actions
}

async function discardDevice(key: string) {
  const store = createLayeredRigDraftStore()
  const bytes = await store.load(key)
  if (!bytes) throw new Error('Device draft no longer available.')
  if (!await adminDialogs.confirm('Delete only this device’s rig draft? This cannot be undone.', 'Delete rig draft')) return
  if (!await store.removeMatching(key, bytes)) throw new Error('Draft changed. Reload before deleting.')
}

export function artworkDetails(row: ArtworkRow, controls: Controls) {
  const root = element('div', 'art-details')
  const status = statusText('admin-status', 'Checking usage…')
  root.append(status)
  async function run(work: () => Promise<void>) {
    root.inert = true
    try { await work() }
    catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not manage artwork.' }
    finally { root.inert = false }
  }
  async function change(target: Target, action: StudioLifecycleAction) {
    if (controls.dirty()) throw new Error('Save or discard changes in the rig editor first.')
    if (!await confirmChange(row, target, action)) return
    await controls.client.artwork.change(target, action)
    await controls.refresh()
  }
  function section(target: Target, usage: StudioArtworkUsage) {
    const isRig = 'sourceSha256' in target
    const title = isRig ? 'Home animation' : target.kind === 'avatar' ? 'Profile portrait' : 'Card artwork'
    root.append(element('strong', '', title))
    if (!isRig || !row.art) root.append(element('p', '', usageLabel(usage)))
    if ((!isRig || !row.art) && !usage.canTrash && target.lifecycle !== 'trashed') root.append(element('p', 'admin-muted', 'Archive to hide this version while keeping existing uses intact.'))
    const onChange = (action: StudioLifecycleAction) => { void run(() => change(target, action)) }
    root.append(changeButtons(target, usage, onChange))
  }
  async function removeLocal() {
    if (controls.dirty()) throw new Error('Save or discard editor changes first.')
    await discardDevice(row.key)
    await controls.refresh()
  }
  if (row.local) root.append(createMenuAction('Delete device draft', 'art-remove-local', () => { void run(removeLocal) }))
  if (row.art?.kind !== 'avatar' && !row.art?.lifecycle && !row.rig?.lifecycle) {
    root.append(createMenuAction('Open rig editor', 'art-open-rig', () => controls.open(row.key), 'primary'))
  }
  void run(async () => {
    if (row.art) section(row.art, await controls.client.artwork.usage(row.art))
    if (row.rig && !row.art?.lifecycle) section(row.rig, await controls.client.artwork.usage(row.rig))
    status.textContent = ''
  })
  return root
}
