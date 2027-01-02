import { adminDialogs } from '../adminDialog'
import './racerRigEditor.css'
import { button, createUiSurface, element } from '@/ui/dom'
import type { LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import type { RacerClient } from './racerClient'
import { bundledRigArtwork, savedRigArtwork, type RigArtworkOption } from './racerRigSources'
import { createLegendaryArtworkExporter } from './racerArtworkExport'
import { createRigArtworkPicker, rigArtworkIdentityNodes } from './racerRigArtworkPicker'
import { loadRigGalleryStatuses } from './racerRigGalleryStatus'
import { firstRigKey, rigError } from './racerRigWorkspace'
import { RacerRigWorkspaceHost } from './racerRigWorkspaceHost'
import { createLayeredRigImporter } from './racerLayeredRigImporter'

class RacerRigEditorController {
  readonly root = createUiSurface('section', 'racer-rig-editor', 'dense')
  private readonly sourceStatus = element('p', 'admin-status')
  private readonly loadStatus = element('p', 'admin-status racer-rig-status')
  private readonly retry = button('Reload artwork list', 'racer-rig-retry', () => { void this.refresh() }, 'tf-menu-action')
  private readonly workspace: RacerRigWorkspaceHost
  private readonly workArea = element('div', 'racer-rig-work-area')
  private readonly artworkIdentity = element('div', 'racer-rig-editor-identity')
  private readonly picker = createRigArtworkPicker(option => { void this.selectArtwork(option) }, open => {
    this.workArea.hidden = open
    if (open) { this.workspace.stop(); void this.refreshStatuses() }
  })
  private readonly artworkExport: ReturnType<typeof createLegendaryArtworkExporter>
  private readonly importer = createLayeredRigImporter({
    options: () => this.options,
    pendingKey: () => this.workspace.dirty() ? this.selected : undefined,
    single: pkg => this.importPackage(pkg),
    saved: keys => this.refreshDraft(keys),
  })
  private readonly builtIn = bundledRigArtwork()
  private options = this.builtIn
  private selected = firstRigKey
  private active = false
  private generation = 0
  private listGeneration = 0
  private statusGeneration = 0
  private readonly visibilityChanged = () => { if (document.hidden) this.workspace.stop() }

  constructor(private readonly client: RacerClient, manage?: (key: string) => void) {
    this.workspace = new RacerRigWorkspaceHost(client.rigs, undefined, () => { void this.refreshStatuses() })
    this.artworkExport = createLegendaryArtworkExporter(client)
    this.loadStatus.setAttribute('role', 'status')
    this.retry.hidden = true
    this.workArea.append(this.artworkIdentity, this.loadStatus, this.workspace.root)
    if (manage) this.root.append(button('Manage artwork & rigs', 'manage-rig-art', () => manage(this.selected), 'tf-menu-action'))
    this.root.append(this.picker.root, this.importer.root, this.artworkExport.root, this.sourceStatus, this.retry, this.workArea)
    document.addEventListener('visibilitychange', this.visibilityChanged)
  }
  private async canSwitch() {
    if (this.workspace.busy()) return false
    return !this.workspace.dirty() || await adminDialogs.confirm('Discard unsaved rig changes?', 'Discard changes')
  }
  private showSelectedArtwork() {
    const active = this.options.find(option => option.key === this.selected)
    this.artworkIdentity.replaceChildren(...rigArtworkIdentityNodes(active))
    this.picker.populate(this.options, this.selected)
  }
  private async selectArtwork(option: RigArtworkOption) {
    if (option.key === this.selected && this.workspace.current === this.selected) { this.picker.setOpen(false); return }
    if (!await this.canSwitch()) return
    this.selected = option.key
    this.showSelectedArtwork()
    this.picker.setOpen(false)
    void this.choose(option)
  }
  private currentLoad() {
    const token = ++this.generation
    return () => this.active && token === this.generation
  }
  private async choose(option: RigArtworkOption) {
    this.workspace.clear()
    const current = this.currentLoad()
    this.loadStatus.textContent = 'Loading artwork…'
    try {
      const artwork = await option.load()
      if (!current()) return
      await this.workspace.load(artwork, current)
      if (current()) this.loadStatus.textContent = ''
    } catch (error) {
      if (current()) this.loadStatus.textContent = rigError(error, 'Could not load artwork.')
    }
  }
  private refreshDraft(keys: readonly string[]) {
    if (!this.active) return
    void this.refreshStatuses()
    if (this.workspace.dirty() || !keys.includes(this.selected)) return
    const option = this.options.find(item => item.key === this.selected)
    if (option) void this.choose(option)
  }
  private async importPackage(pkg: LayeredRigPackage) {
    const option = this.options.find(item => item.key === pkg.manifest.source.key)
    if (!option) throw new Error('Matching artwork revision is not in the gallery. Reload the artwork list and try again.')
    if (!await this.canSwitch()) return false
    const current = this.currentLoad()
    const artwork = await option.load()
    if (!current()) return false
    const imported = await this.workspace.import(artwork, pkg, current)
    if (!imported || !current()) return false
    this.selected = option.key
    this.showSelectedArtwork()
    this.picker.setOpen(false)
    this.loadStatus.textContent = ''
    return true
  }
  private async refreshStatuses() {
    if (!this.active) return
    const token = ++this.statusGeneration
    this.picker.setStatuses(new Map())
    const statuses = await loadRigGalleryStatuses(this.client.rigs, this.options)
    if (this.active && token === this.statusGeneration) this.picker.setStatuses(statuses)
  }
  private updateOptions(uploaded: readonly RigArtworkOption[]) {
    const keys = new Set([...this.builtIn, ...uploaded].map(item => item.key))
    if (!keys.has(this.selected) && !this.workspace.dirty()) {
      this.generation++
      this.workspace.clear()
      this.selected = firstRigKey
    }
    const retained = this.options.filter(item => item.key === this.selected && !keys.has(item.key))
    this.options = [...this.builtIn, ...uploaded, ...retained]
  }
  private loadSelected() {
    const selected = this.options.find(item => item.key === this.selected)
    if (selected) void this.choose(selected)
  }
  async refresh(key?: string) {
    this.active = true
    const listToken = ++this.listGeneration
    const previousKey = this.selected
    this.showSelectedArtwork()
    const option = this.options.find(item => item.key === this.selected)
    if (!key && !this.workspace.current && option) void this.choose(option)
    this.sourceStatus.textContent = 'Loading saved artwork…'
    this.retry.hidden = true
    try {
      const uploaded = await savedRigArtwork(this.client)
      if (!this.active || listToken !== this.listGeneration) return
      this.updateOptions(uploaded)
      this.showSelectedArtwork()
      void this.refreshStatuses()
      this.sourceStatus.textContent = ''
      const target = this.options.find(item => item.key === key)
      if (target) await this.selectArtwork(target)
      else if (key) this.sourceStatus.textContent = 'Artwork unavailable. Refresh the artwork list.'
      else if (previousKey !== this.selected) this.loadSelected()
    } catch (error) {
      if (!this.active || listToken !== this.listGeneration) return
      this.sourceStatus.textContent = rigError(error, 'Could not list saved artwork.')
      this.retry.hidden = false
      void this.refreshStatuses()
    }
  }
  dirty() { return this.workspace.dirty() }
  suspend() {
    this.active = false
    this.generation++; this.listGeneration++; this.statusGeneration++
    this.picker.setOpen(false)
    this.workspace.stop()
    this.artworkExport.stop()
    this.importer.stop()
  }
  dispose() {
    this.suspend()
    document.removeEventListener('visibilitychange', this.visibilityChanged)
    this.workspace.dispose()
  }
}
export function createRacerRigEditor(client: RacerClient, manage?: (key: string) => void) {
  const editor = new RacerRigEditorController(client, manage)
  return Object.assign(editor.root, { refresh: (key?: string) => editor.refresh(key), dirty: () => editor.dirty(), suspend: () => editor.suspend(), dispose: () => editor.dispose() })
}
