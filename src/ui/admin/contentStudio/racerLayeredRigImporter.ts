import { readStoredZip } from '@/infrastructure/export/readStoredZip'
import { MAX_STORED_ZIP_BYTES, type ZipEntry } from '@/infrastructure/export/storedZip'
import { saveNewLayeredRigDrafts } from '@/infrastructure/storage/layeredRigDraftStore'
import { decodeWheelRig, MAX_LAYERED_RIG_BYTES, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import { button, element } from '@/ui/dom'
import { prepareLayeredRigArtwork } from './racerLayeredRigAssets'
import type { RigArtworkOption } from './racerRigSources'
import { rigError } from './racerRigWorkspace'

interface ImportActions {
  options(): readonly RigArtworkOption[]
  pendingKey(): string | undefined
  single(pkg: LayeredRigPackage): Promise<boolean>
  saved(keys: readonly string[]): void
}

function kitEntries(bytes: Uint8Array) {
  const entries = readStoredZip(bytes, MAX_STORED_ZIP_BYTES)
  const packages = entries.filter(entry => entry.name.toLowerCase().endsWith('.wheelrig'))
  if (!packages.length && !entries.some(entry => entry.name === 'rig.json')) {
    throw new Error('Choose a rig or the original ZIP containing .wheelrig files.')
  }
  return packages
}

async function checkPackage(entry: ZipEntry, options: readonly RigArtworkOption[], drafts: Map<string, Uint8Array>) {
  try {
    const pkg = await decodeWheelRig(entry.bytes)
    const key = pkg.manifest.source.key
    if (drafts.has(key)) throw new Error('Two rigs target the same artwork.')
    const option = options.find(item => item.key === key)
    if (!option) throw new Error('Matching artwork is missing. Reload the artwork list and retry.')
    await prepareLayeredRigArtwork(pkg, await option.load())
    drafts.set(key, entry.bytes)
  } catch (error) {
    throw new Error(`${entry.name} — ${rigError(error, 'Invalid rig.')} No drafts saved.`)
  }
}

function summary(saved: number, kept: number) {
  const message = `Saved ${saved} ${saved === 1 ? 'draft' : 'drafts'} on this device.`
  return kept ? `${message} Kept ${kept} existing ${kept === 1 ? 'draft' : 'drafts'}.` : message
}

export function createLayeredRigImporter(actions: ImportActions) {
  const root = element('div')
  const row = element('div', 'racer-rig-row')
  const file = element('input')
  file.type = 'file'
  file.accept = '.wheelrig,.zip,application/zip'
  file.hidden = true
  const status = element('p', 'admin-status racer-rig-status')
  status.setAttribute('role', 'status')
  const action = button('Import rig or ZIP', 'layered-rig-import', () => file.click(), 'tf-menu-action')
  row.append(action, file)
  root.append(row, status)
  let generation = 0

  async function importKit(entries: readonly ZipEntry[], current: () => boolean) {
    const drafts = new Map<string, Uint8Array>()
    // Validate one rig at a time. Keep only views into the original ZIP for the transaction.
    for (const entry of entries) {
      if (!current()) return
      status.textContent = `Checking rig ${drafts.size + 1} of ${entries.length}…`
      await checkPackage(entry, actions.options(), drafts)
    }
    if (!current()) return
    const conflict = () => drafts.has(actions.pendingKey() ?? '')
    if (conflict()) throw new Error('Save the open rig before importing this ZIP. No drafts saved.')
    status.textContent = 'Saving drafts on this device…'
    const added = await saveNewLayeredRigDrafts(drafts, () => current() && !conflict())
    if (!current()) return
    status.textContent = summary(added.length, drafts.size - added.length)
    if (added.length) actions.saved(added)
  }

  async function read(selected: File) {
    if (action.disabled) return
    const token = ++generation
    const current = () => token === generation
    action.disabled = true
    status.textContent = 'Checking rig archive…'
    try {
      if (selected.size > MAX_STORED_ZIP_BYTES) throw new Error('Choose a ZIP up to 64 MiB.')
      const bytes = new Uint8Array(await selected.arrayBuffer())
      if (!current()) return
      const entries = kitEntries(bytes)
      if (entries.length) { await importKit(entries, current); return }
      if (bytes.length > MAX_LAYERED_RIG_BYTES) throw new Error('Choose a single .wheelrig up to 32 MiB.')
      const pkg = await decodeWheelRig(bytes)
      if (!current()) return
      const imported = await actions.single(pkg)
      if (current()) status.textContent = imported ? 'Layered rig ready to edit.' : ''
    } catch (error) {
      if (current()) status.textContent = rigError(error, 'Could not import rig archive.')
    } finally {
      if (current()) action.disabled = false
    }
  }
  file.addEventListener('change', () => {
    const selected = file.files?.[0]
    file.value = ''
    if (selected) void read(selected)
  })
  return { root, stop() { generation++; action.disabled = false; status.textContent = '' } }
}
