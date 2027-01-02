import { adminDialogs } from '../adminDialog'
import { button, createUiSurface, element } from '@/ui/dom'
import type { LayeredRigDraftStore } from '@/infrastructure/storage/layeredRigDraftStore'
import { editPoint, layerEditPoints, findRigLayer, moveLayerEditPoint, resetRigLayer, setChestMotion, setLayerAnimation, type LayerEditMode, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import { encodeWheelRig, type LayeredRigManifest, type LayeredRigPackage, type LayeredRigPoint } from '@/presentation/racerMotion/layeredRigFormat'
import { createRigHistory } from './racerRigHistory'
import { createLayeredRigControls } from './racerLayeredRigControls'
import { createLayeredRigPreview } from './racerLayeredRigPreview'
import { createLayeredRigStage } from './racerLayeredRigStage'
import { downloadRigArchive } from './racerArtworkExport'
import { rigError } from './racerRigWorkspace'
import type { RacerRigCloudClient, RacerRigCloudMetadata } from './racerRigCloudClient'
import { createStudioPublishConfirmation } from './studioEditorControls'

export interface LayeredRigWorkspaceContext {
  readonly remote?: RacerRigCloudMetadata | undefined
  readonly localBackup?: Uint8Array<ArrayBuffer> | undefined
  readonly origin: 'local' | 'cloud' | 'import'
}

export class RacerLayeredRigWorkspace {
  readonly root = element('div', 'racer-rig-workspace layered-rig-workspace')
  private readonly status = element('p', 'admin-status racer-rig-status')
  private readonly history = createRigHistory<LayeredRigManifest>(this.root, 'layered-rig',
    () => this.manifest, value => this.update(value, false))
  private readonly save = button('Save draft', 'layered-rig-save', () => { void this.persist() }, 'tf-menu-action tf-menu-action--primary')
  private readonly publishButton = button('Publish', 'layered-rig-publish', () => this.confirmPublish(), 'tf-menu-action')
  private readonly confirmation = createStudioPublishConfirmation({ prefix: 'layered-rig', onConfirm: () => { this.confirmation.hide(); void this.publish() } })
  private readonly reset = button('Reset layer', 'layered-rig-reset', () => this.resetLayer(), 'tf-menu-action')
  private readonly export = button('Export rig', 'layered-rig-export', () => this.download(), 'tf-menu-action')
  private readonly remove = button('Discard draft', 'layered-rig-remove', () => { void this.removeRig() }, 'tf-menu-action')
  private readonly stage = createLayeredRigStage({ select: id => this.selectPoint(id), move: point => this.move(point), tap: () => this.onTap() })
  private readonly preview = createLayeredRigPreview(this.stage.canvas, error => this.failed(error))
  private readonly controls = createLayeredRigControls({
    state: () => this.state(), selectLayer: (id, joint) => this.selectLayer(id, joint), selectMode: mode => this.selectMode(mode),
    selectPoint: id => { this.selectPoint(id); this.stage.focus() }, move: point => this.move(point),
    motion: (key, value) => this.setMotion(key, value), chest: (key, value) => this.setChest(key, value),
    tap: () => this.onTap(), toggleSolo: () => this.toggleSolo(),
  })
  private pkg: LayeredRigPackage | undefined
  private manifest: LayeredRigManifest | undefined
  private saved: LayeredRigManifest | undefined
  private published: LayeredRigManifest | undefined
  private replaceLocal = false
  private remote: RacerRigCloudMetadata | undefined
  private localBackup: Uint8Array<ArrayBuffer> | undefined
  private selection: LayerEditSelection = { layerId: '', mode: 'joints', pointId: 'pivot' }
  private playing = false
  private solo = false
  private saving = false

  constructor(private readonly cloud: RacerRigCloudClient, private readonly store: LayeredRigDraftStore, private readonly onRemove: (deviceCopy?: Uint8Array<ArrayBuffer>) => Promise<void>,
    private readonly onStatusChanged?: () => void) {
    const artwork = element('div', 'racer-rig-art')
    const panels = element('div', 'racer-rig-controls')
    const actions = createUiSurface('div', 'racer-rig-row')
    const publication = createUiSurface('div', 'racer-rig-row layered-rig-publication')
    publication.append(this.save, this.publishButton)
    actions.append(this.reset, this.export, this.remove)
    this.controls.advanced.append(actions)
    this.history.tools.append(this.controls.solo)
    this.status.setAttribute('role', 'status')
    artwork.append(this.stage.root, this.stage.controls)
    panels.append(this.controls.modes, this.controls.tabs, this.controls.points, this.controls.motion,
      this.history.tools, publication, this.confirmation.root, this.status, this.controls.advanced)
    this.root.append(artwork, panels)
    this.root.hidden = true
  }

  private state() {
    return this.manifest ? { manifest: this.manifest, selection: this.selection, playing: this.playing, solo: this.solo } : undefined
  }
  dirty() { return !!this.manifest && this.manifest !== this.saved && this.manifest !== this.published }
  busy() { return this.saving }
  private canPublish() { return !!this.manifest && this.manifest !== this.published && !this.saving }
  private describe() {
    if (this.dirty()) return 'Unsaved changes'
    if (this.published === this.manifest) return 'Published to database.'
    return this.localBackup ? 'Draft saved on this device.' : 'Previous database draft loaded.'
  }
  private render() {
    const state = this.state()
    if (!state) return
    this.stage.render(state)
    this.controls.render(state)
    this.save.disabled = !this.dirty() || this.saving
    this.publishButton.disabled = !this.canPublish()
    this.publishButton.textContent = this.manifest === this.published ? 'Published' : 'Publish'
    if (this.publishButton.disabled) this.confirmation.hide()
    this.remove.disabled = this.saving
    this.remove.hidden = !!this.remote && !this.localBackup && !this.dirty()
    this.remove.textContent = this.localBackup && !this.replaceLocal ? 'Discard local draft' : 'Discard changes'
  }

  load(pkg: LayeredRigPackage, images: ReadonlyMap<string, HTMLImageElement>, context: LayeredRigWorkspaceContext) {
    this.clear()
    this.preview.load(pkg.manifest, images)
    this.pkg = pkg
    this.manifest = pkg.manifest
    this.remote = context.remote
    this.localBackup = context.localBackup
    this.replaceLocal = context.origin === 'import' && !!this.localBackup
    if (context.origin === 'cloud' && this.remote?.state === 'published') this.published = pkg.manifest
    else if (context.origin !== 'import') this.saved = pkg.manifest
    const start = pkg.manifest.layers.find(layer => layer.id === 'torso') ?? pkg.manifest.layers[0]
    this.selection = { layerId: start?.id ?? '', mode: 'placement', pointId: 'placement' }
    this.root.hidden = false
    this.status.textContent = context.origin === 'import' ? 'Imported. Drafts stay on this device.' : this.describe()
    this.controls.load(pkg.manifest)
    this.stage.reset()
    this.render()
  }

  private selectLayer(id: string, joint?: string) {
    if (!this.manifest) return
    const mode = joint ? 'joints' : this.selection.mode
    const point = layerEditPoints(findRigLayer(this.manifest, id), mode)[0]
    this.selection = { mode, layerId: id, pointId: joint ? `joint:${joint}` : point?.id ?? 'pivot' }
    if (this.solo) this.isolate(id)
    this.render()
    if (!this.playing) this.stage.focus()
  }
  private selectMode(mode: LayerEditMode | 'animate') {
    if (!this.manifest) return
    if (mode === 'animate') {
      if (this.selection.mode === 'mesh') this.selection = { ...this.selection, mode: 'joints', pointId: 'pivot' }
      this.toggle()
      return
    }
    if (this.playing) this.stop()
    const layer = findRigLayer(this.manifest, this.selection.layerId)
    const pointId = mode === this.selection.mode ? this.selection.pointId : layerEditPoints(layer, mode)[0]?.id ?? 'pivot'
    this.selection = { ...this.selection, mode, pointId }
    this.render()
    this.stage.focus()
  }
  private selectPoint(id: string) { this.selection = { ...this.selection, pointId: id }; this.render() }
  private setChest(key: 'idle' | 'tap', value: number) {
    const { layerId, pointId } = this.selection
    if (this.manifest) this.update(setChestMotion(this.manifest, layerId, pointId, key, value))
  }
  private move(point: LayeredRigPoint) {
    if (this.manifest) this.update(moveLayerEditPoint(this.manifest, this.selection, point))
  }
  private setMotion(key: 'idleDegrees' | 'tapDegrees', value: number) {
    if (this.manifest) this.update(setLayerAnimation(this.manifest, this.selection.layerId, key, value))
  }
  private update(manifest: LayeredRigManifest, record = true) {
    const previous = this.manifest
    if (!previous || manifest === previous) return false
    try {
      this.preview.update(manifest)
      if (record) this.history.remember(previous)
      this.manifest = manifest
      this.confirmation.hide()
      this.status.textContent = this.describe()
      this.render()
      return true
    } catch (error) { this.failed(error); return false }
  }
  private resetLayer() {
    if (!this.manifest || !this.pkg) return
    this.stop()
    this.update(resetRigLayer(this.manifest, this.pkg.manifest, this.selection.layerId))
    this.selection = { ...this.selection, pointId: editPoint(this.manifest, this.selection).id }
    this.render()
  }
  private toggleSolo() {
    this.solo = !this.solo
    this.isolate(this.solo ? this.selection.layerId : undefined)
    this.render()
  }
  private isolate(id: string | undefined) {
    try { this.preview.isolate(id) }
    catch (error) { this.failed(error) }
  }
  private toggle() {
    if (this.playing) { this.stop(); return }
    if (!this.manifest) return
    this.preview.play()
    this.playing = true
    this.render()
  }
  private onTap() { if (this.playing) this.preview.tap() }
  stop() {
    this.playing = false
    try { this.preview.stop() }
    catch (error) { this.failed(error) }
    this.render()
  }
  private failed(error: unknown) {
    this.playing = false
    this.status.textContent = rigError(error, 'Could not preview this rig.')
    this.render()
  }

  private endWrite(pkg: LayeredRigPackage) {
    if (this.pkg !== pkg) return
    this.saving = false
    this.render()
  }
  private async confirmLocalSave() {
    return !this.replaceLocal || await adminDialogs.confirm('Replace the existing draft on this device?', 'Replace draft')
  }
  private async persist() {
    const pkg = this.pkg, manifest = this.manifest
    if (!pkg || !manifest || this.saving || !this.dirty()) return
    if (!await this.confirmLocalSave()) return
    this.saving = true
    this.status.textContent = 'Saving on this device…'
    this.render()
    try {
      const bytes = encodeWheelRig(pkg, manifest)
      await this.store.save(manifest.source.key, bytes, this.localBackup ?? null)
      if (this.pkg !== pkg) return
      this.saved = manifest
      this.localBackup = bytes
      this.replaceLocal = false
      this.status.textContent = this.dirty() ? 'Draft saved locally. New edits are unsaved.' : this.describe()
      this.onStatusChanged?.()
    } catch (error) {
      if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not save on this device. Export a copy instead.')
    } finally { this.endWrite(pkg) }
  }
  private confirmPublish() {
    if (!this.canPublish()) return
    const detail = this.localBackup ? ' This replaces your draft on this device.' : ''
    this.confirmation.show('this rig to the database', `A published Legendary rig animates its matching racer on Home when equipped.${detail}`)
  }
  private async retireLocal(key: string) {
    if (!this.localBackup) return ''
    try {
      const removed = await this.store.removeMatching(key, this.localBackup)
      if (!removed) return ' A newer local draft was kept.'
      return ''
    } catch (error) { return ` Local draft kept. ${rigError(error, 'Cleanup failed.')}` }
  }
  private completePublish(manifest: LayeredRigManifest, published: RacerRigCloudMetadata, warning: string) {
    this.remote = published
    this.published = manifest
    if (!warning) { this.localBackup = this.saved = undefined; this.replaceLocal = false }
    this.status.textContent = (this.dirty() ? 'Published. New edits are unsaved.' : this.describe()) + warning
  }
  private async publish() {
    const pkg = this.pkg, manifest = this.manifest
    if (!pkg || !manifest || !this.canPublish()) return
    this.saving = true
    this.status.textContent = 'Publishing to database…'
    this.render()
    try {
      const { key, sha256 } = manifest.source
      const published = await this.cloud.publish(key, sha256, encodeWheelRig(pkg, manifest), this.remote?.revision ?? null)
      if (this.pkg !== pkg) return
      const warning = await this.retireLocal(key)
      if (this.pkg !== pkg) return
      this.completePublish(manifest, published, warning)
      this.onStatusChanged?.()
    } catch (error) {
      if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not publish. Your edits are still here.')
    } finally { this.endWrite(pkg) }
  }
  private download() {
    if (!this.manifest || !this.pkg) return
    try {
      downloadRigArchive(encodeWheelRig(this.pkg, this.manifest), 'racer-rig.wheelrig')
      this.status.textContent = 'Rig download started.'
    } catch (error) { this.status.textContent = rigError(error, 'Could not export rig.') }
  }
  private async removeRig() {
    if (!this.pkg || this.saving) return
    const backup = this.replaceLocal ? undefined : this.localBackup
    const what = backup ? 'the local draft and unsaved changes' : 'unsaved changes'
    if (!await adminDialogs.confirm(`Discard ${what}? The database will stay unchanged.`, 'Discard changes')) return
    const pkg = this.pkg
    this.saving = true
    this.render()
    try { await this.onRemove(backup); this.onStatusChanged?.() }
    catch (error) { if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not remove the layered rig.') }
    finally { this.endWrite(pkg) }
  }
  clear() {
    this.preview.dispose()
    this.history.clear()
    this.pkg = this.manifest = this.saved = this.published = undefined
    this.replaceLocal = false
    this.remote = this.localBackup = undefined
    this.confirmation.hide()
    this.playing = this.solo = this.saving = false
    this.root.hidden = true
  }
}
