import { decodeWheelRig, MAX_LAYERED_RIG_BYTES, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import { button, element } from '@/ui/dom'
import { rigError } from './racerRigWorkspace'

export function createLayeredRigImporter(onImport: (pkg: LayeredRigPackage) => Promise<boolean>) {
  const root = element('div', 'racer-rig-row')
  const file = element('input')
  file.type = 'file'
  file.accept = '.wheelrig,.zip'
  file.hidden = true
  const status = element('p', 'admin-status racer-rig-status')
  status.setAttribute('role', 'status')
  const action = button('Import layered rig', 'layered-rig-import', () => file.click(), 'tf-menu-action')
  root.append(action, file, status)
  let generation = 0
  async function read(selected: File) {
    const token = ++generation
    action.disabled = true
    status.textContent = 'Checking layered rig…'
    try {
      if (selected.size > MAX_LAYERED_RIG_BYTES) throw new Error('Choose a single .wheelrig package (maximum 32 MiB).')
      const pkg = await decodeWheelRig(new Uint8Array(await selected.arrayBuffer()))
      if (token !== generation) return
      const imported = await onImport(pkg)
      if (token === generation) status.textContent = imported ? 'Layered rig ready to edit.' : ''
    } catch (error) {
      if (token === generation) status.textContent = rigError(error, 'Could not import layered rig.')
    } finally {
      if (token === generation) action.disabled = false
    }
  }
  file.addEventListener('change', () => {
    const selected = file.files?.[0]
    file.value = ''
    if (selected) void read(selected)
  })
  return { root, stop() { generation++; action.disabled = false; status.textContent = '' } }
}
