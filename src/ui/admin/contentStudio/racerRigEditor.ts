import './racerRigEditor.css'
import { button, createUiSurface, element } from '@/ui/dom'
import type { RacerClient } from './racerClient'
import { bundledRigArtwork, savedRigArtwork, type RigArtworkOption } from './racerRigSources'
import { firstRigKey, RacerRigWorkspace, rigError } from './racerRigWorkspace'

export function createRacerRigEditor(client: RacerClient) {
  const root = createUiSurface('section', 'racer-rig-editor', 'dense')
  const sourceGroup = createUiSurface('section', 'racer-rig-group')
  const picker = element('select', 'admin-announcement-input')
  picker.setAttribute('aria-label', 'Racer artwork')
  const sourceLabel = element('label', 'racer-rig-field', 'Artwork')
  sourceLabel.append(picker)
  const sourceStatus = element('p', 'admin-status')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const retry = button('Reload artwork list', 'racer-rig-retry', () => { void refresh() }, 'tf-menu-action')
  retry.hidden = true
  sourceGroup.append(sourceLabel, sourceStatus, retry)
  const workspace = new RacerRigWorkspace(status)
  root.append(sourceGroup, status, workspace.root)
  const builtIn = bundledRigArtwork()
  let options = builtIn
  let active = false, generation = 0, listGeneration = 0

  async function choose(option: RigArtworkOption) {
    workspace.clear()
    const token = ++generation
    const isCurrent = () => active && token === generation
    status.textContent = 'Loading artwork…'
    try {
      const artwork = await option.load()
      if (!isCurrent()) return
      await workspace.load(artwork, isCurrent)
    } catch (error) {
      if (isCurrent()) status.textContent = rigError(error, 'Could not load artwork.')
    }
  }
  function populate() {
    const value = workspace.current ?? picker.value
    picker.replaceChildren(...options.map(item => new Option(item.label, item.key)))
    picker.value = options.some(item => item.key === value) ? value : firstRigKey
  }
  async function refresh() {
    active = true
    const listToken = ++listGeneration
    if (!picker.options.length) populate()
    const option = options.find(item => item.key === picker.value)
    if (!workspace.current && option) void choose(option)
    sourceStatus.textContent = 'Loading saved artwork…'
    retry.hidden = true
    try {
      const uploaded = await savedRigArtwork(client)
      if (!active || listToken !== listGeneration) return
      const keys = new Set([...builtIn, ...uploaded].map(item => item.key))
      const retained = options.filter(item => item.key === picker.value && !keys.has(item.key))
      options = [...builtIn, ...uploaded, ...retained]
      populate()
      sourceStatus.textContent = ''
    } catch (error) {
      if (!active || listToken !== listGeneration) return
      sourceStatus.textContent = rigError(error, 'Could not list saved artwork.')
      retry.hidden = false
    }
  }
  picker.addEventListener('change', () => {
    if (workspace.dirty() && !window.confirm('Discard unsaved rig changes?')) { picker.value = workspace.current ?? firstRigKey; return }
    const option = options.find(item => item.key === picker.value)
    if (option) void choose(option)
  })
  function suspend() {
    active = false
    generation++; listGeneration++
    workspace.stop()
  }
  function visibilityChanged() { if (document.hidden) workspace.stop() }
  document.addEventListener('visibilitychange', visibilityChanged)
  return Object.assign(root, { refresh, dirty: () => workspace.dirty(), suspend, dispose: () => {
    suspend()
    document.removeEventListener('visibilitychange', visibilityChanged)
    workspace.dispose()
  } })
}
