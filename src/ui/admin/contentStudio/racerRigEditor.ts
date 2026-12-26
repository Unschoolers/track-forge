import './racerRigEditor.css'
import { button, createUiSurface, element } from '@/ui/dom'
import type { RacerClient } from './racerClient'
import { bundledRigArtwork, savedRigArtwork, type RigArtworkOption } from './racerRigSources'
import { createLegendaryArtworkExporter } from './racerArtworkExport'
import { createRigArtworkPicker } from './racerRigArtworkPicker'
import { firstRigKey, RacerRigWorkspace, rigError } from './racerRigWorkspace'

function createRigStatus() {
  const status = element('p', 'admin-status racer-rig-status')
  status.setAttribute('role', 'status')
  return status
}

export function createRacerRigEditor(client: RacerClient) {
  const root = createUiSurface('section', 'racer-rig-editor', 'dense')
  const sourceStatus = element('p', 'admin-status')
  const loadStatus = createRigStatus()
  const status = createRigStatus()
  const retry = button('Reload artwork list', 'racer-rig-retry', () => { void refresh() }, 'tf-menu-action')
  retry.hidden = true
  const workspace = new RacerRigWorkspace(status)
  const workArea = element('div', 'racer-rig-work-area')
  workArea.append(loadStatus, workspace.root)
  const picker = createRigArtworkPicker(selectArtwork, open => {
    workArea.hidden = open
    if (open) workspace.stop()
  })
  const artworkExport = createLegendaryArtworkExporter(client)
  root.append(picker.root, artworkExport.root, sourceStatus, retry, workArea)
  const builtIn = bundledRigArtwork()
  let options = builtIn
  let selected = firstRigKey
  let active = false, generation = 0, listGeneration = 0

  function selectArtwork(option: RigArtworkOption) {
    if (option.key === selected && workspace.current === selected) { picker.setOpen(false); return }
    if (workspace.dirty() && !window.confirm('Discard unsaved rig changes?')) return
    selected = option.key
    picker.populate(options, selected)
    picker.setOpen(false)
    void choose(option)
  }

  async function choose(option: RigArtworkOption) {
    workspace.clear()
    const token = ++generation
    const isCurrent = () => active && token === generation
    loadStatus.textContent = 'Loading artwork…'
    try {
      const artwork = await option.load()
      if (!isCurrent()) return
      await workspace.load(artwork, isCurrent)
      if (isCurrent()) loadStatus.textContent = ''
    } catch (error) {
      if (isCurrent()) loadStatus.textContent = rigError(error, 'Could not load artwork.')
    }
  }
  async function refresh() {
    active = true
    const listToken = ++listGeneration
    picker.populate(options, selected)
    const option = options.find(item => item.key === selected)
    if (!workspace.current && option) void choose(option)
    sourceStatus.textContent = 'Loading saved artwork…'
    retry.hidden = true
    try {
      const uploaded = await savedRigArtwork(client)
      if (!active || listToken !== listGeneration) return
      const keys = new Set([...builtIn, ...uploaded].map(item => item.key))
      const retained = options.filter(item => item.key === selected && !keys.has(item.key))
      options = [...builtIn, ...uploaded, ...retained]
      picker.populate(options, selected)
      sourceStatus.textContent = ''
    } catch (error) {
      if (!active || listToken !== listGeneration) return
      sourceStatus.textContent = rigError(error, 'Could not list saved artwork.')
      retry.hidden = false
    }
  }
  function suspend() {
    active = false
    generation++; listGeneration++
    picker.setOpen(false)
    workspace.stop()
    artworkExport.stop()
  }
  function visibilityChanged() { if (document.hidden) workspace.stop() }
  document.addEventListener('visibilitychange', visibilityChanged)
  return Object.assign(root, { refresh, dirty: () => workspace.dirty(), suspend, dispose: () => {
    suspend()
    document.removeEventListener('visibilitychange', visibilityChanged)
    workspace.dispose()
  } })
}
