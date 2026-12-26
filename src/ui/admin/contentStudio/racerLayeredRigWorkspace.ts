import { button, createUiSurface, element } from '@/ui/dom'
import type { LayeredRigDraftStore } from '@/infrastructure/storage/layeredRigDraftStore'
import { editPoint, layerEditPoints, findRigLayer, moveLayerEditPoint, resetRigLayer, setLayerAnimation, type LayerEditMode, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import { encodeWheelRig, type LayeredRigManifest, type LayeredRigPackage, type LayeredRigPoint } from '@/presentation/racerMotion/layeredRigFormat'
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
  readonly fromCloud: boolean
}

function cloudStatus(record: RacerRigCloudMetadata): string {
  if (record.state === 'published') return 'Published rig · database only.'
  return record.publishedRevision ? 'Database draft saved · previous publication retained.' : 'Database draft saved.'
}

export class RacerLayeredRigWorkspace {
  readonly root = element('div', 'racer-rig-workspace layered-rig-workspace')
  private readonly status = element('p', 'admin-status racer-rig-status')
  private readonly play = button('Play idle', 'layered-rig-play', () => this.toggle(), 'tf-menu-action')
  private readonly tap = button('Tap reaction', 'layered-rig-tap', () => this.onTap(), 'tf-menu-action')
  private readonly save = button('Save draft', 'layered-rig-save', () => { void this.persist() }, 'tf-menu-action tf-menu-action--primary')
  private readonly publishButton = button('Publish', 'layered-rig-publish', () => this.confirmPublish(), 'tf-menu-action')
  private readonly confirmation = createStudioPublishConfirmation({ prefix: 'layered-rig', onConfirm: () => { this.confirmation.hide(); void this.publish() } })
  private readonly reset = button('Reset layer', 'layered-rig-reset', () => this.resetLayer(), 'tf-menu-action')
  private readonly export = button('Export rig', 'layered-rig-export', () => this.download(), 'tf-menu-action')
  private readonly remove = button('Remove device copy', 'layered-rig-remove', () => { void this.removeRig() }, 'tf-menu-action')
  private readonly stage = createLayeredRigStage({ select: id => this.selectPoint(id), move: point => this.move(point), tap: () => this.onTap() })
  private readonly preview = createLayeredRigPreview(this.stage.canvas, error => this.failed(error))
  private readonly controls = createLayeredRigControls({
    state: () => this.state(), selectLayer: id => this.selectLayer(id), selectMode: mode => this.selectMode(mode),
    selectPoint: id => { this.selectPoint(id); this.stage.focus() }, move: point => this.move(point),
    motion: (key, value) => this.setMotion(key, value), toggleSolo: () => this.toggleSolo(),
  })
  private pkg: LayeredRigPackage | undefined
  private manifest: LayeredRigManifest | undefined
  private saved: LayeredRigManifest | undefined
  private remote: RacerRigCloudMetadata | undefined
  private localBackup: Uint8Array<ArrayBuffer> | undefined
  private selection: LayerEditSelection = { layerId: '', mode: 'joints', pointId: 'pivot' }
  private playing = false
  private solo = false
  private saving = false

  constructor(private readonly cloud: RacerRigCloudClient, private readonly store: LayeredRigDraftStore, private readonly onRemove: (deviceCopy?: Uint8Array<ArrayBuffer>) => Promise<void>) {
    const artwork = element('div', 'racer-rig-art')
    const panels = element('div', 'racer-rig-controls')
    const toolbar = createUiSurface('div', 'racer-rig-row')
    const actions = createUiSurface('div', 'racer-rig-row')
    toolbar.append(this.play, this.tap)
    const publication = createUiSurface('div', 'racer-rig-row')
    publication.append(this.save, this.publishButton)
    actions.append(this.reset, this.export, this.remove)
    this.status.setAttribute('role', 'status')
    artwork.append(this.stage.root, this.stage.controls, toolbar, publication, this.confirmation.root, this.status, this.controls.selection)
    panels.append(this.controls.edit, this.controls.motion, actions)
    this.root.append(artwork, panels)
    this.root.hidden = true
  }

  private state() {
    return this.manifest ? { manifest: this.manifest, selection: this.selection, playing: this.playing, solo: this.solo } : undefined
  }
  dirty() { return this.manifest !== undefined && this.manifest !== this.saved }
  busy() { return this.saving }
  private canPublish() { return this.remote?.state === 'draft' && !this.dirty() && !this.saving }
  private render() {
    const state = this.state()
    if (!state) return
    this.stage.render(state)
    this.controls.render(state)
    this.play.textContent = this.playing ? 'Edit rig' : 'Play idle'
    this.play.setAttribute('aria-pressed', String(this.playing))
    this.tap.hidden = !this.playing
    this.save.disabled = !this.dirty() || this.saving
    this.publishButton.disabled = !this.canPublish()
    this.publishButton.textContent = this.remote?.state === 'published' && !this.dirty() ? 'Published' : 'Publish'
    if (this.publishButton.disabled) this.confirmation.hide()
    this.remove.disabled = this.saving
    this.remove.hidden = !!this.remote && !this.localBackup
    this.remove.textContent = this.localBackup ? 'Remove device copy' : 'Discard imported rig'
  }

  load(pkg: LayeredRigPackage, images: ReadonlyMap<string, HTMLImageElement>, context: LayeredRigWorkspaceContext) {
    this.clear()
    this.preview.load(pkg.manifest, images)
    this.pkg = pkg
    this.manifest = pkg.manifest
    this.saved = context.fromCloud ? pkg.manifest : undefined
    this.remote = context.remote
    this.localBackup = context.localBackup
    this.selection = { layerId: pkg.manifest.layers[0]?.id ?? '', mode: 'joints', pointId: 'pivot' }
    this.root.hidden = false
    this.status.textContent = context.fromCloud && this.remote ? cloudStatus(this.remote)
      : context.localBackup ? 'Device copy available. Save draft to store this rig in the database.'
      : 'Imported layered rig. Save draft to store it in the database.'
    this.stage.reset()
    this.render()
  }

  private selectLayer(id: string) {
    if (!this.manifest) return
    const point = layerEditPoints(findRigLayer(this.manifest, id), this.selection.mode)[0]
    this.selection = { ...this.selection, layerId: id, pointId: point?.id ?? 'pivot' }
    if (this.solo) this.isolate(id)
    this.render()
    this.stage.focus()
  }
  private selectMode(mode: LayerEditMode) {
    if (!this.manifest) return
    const point = layerEditPoints(findRigLayer(this.manifest, this.selection.layerId), mode)[0]
    this.selection = { ...this.selection, mode, pointId: point?.id ?? 'pivot' }
    this.render()
    this.stage.focus()
  }
  private selectPoint(id: string) { this.selection = { ...this.selection, pointId: id }; this.render() }
  private move(point: LayeredRigPoint) {
    if (this.manifest) this.update(moveLayerEditPoint(this.manifest, this.selection, point))
  }
  private setMotion(key: 'idleDegrees' | 'tapDegrees', value: number) {
    if (this.manifest) this.update(setLayerAnimation(this.manifest, this.selection.layerId, key, value))
  }
  private update(manifest: LayeredRigManifest) {
    if (manifest === this.manifest) return
    try {
      this.preview.update(manifest)
      this.manifest = manifest
      this.status.textContent = 'Unsaved changes'
      this.render()
    } catch (error) { this.failed(error) }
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

  private async clearSavedBackup(key: string, backup: Uint8Array<ArrayBuffer> | undefined): Promise<string> {
    if (!backup) return ''
    try {
      return await this.store.removeMatching(key, backup) ? '' : ' A different device copy was kept.'
    } catch (error) {
      return ` Device copy cleanup failed: ${rigError(error, 'Remove it manually.')}`
    }
  }
  private confirmSave() {
    return this.saved || (!this.remote && !this.localBackup) || window.confirm('Save this imported or recovered rig as the latest database draft? The old device copy, if any, will be retired. Previous publication will be retained.')
  }
  private completeSave(manifest: LayeredRigManifest, record: RacerRigCloudMetadata, warning: string) {
    this.remote = record
    this.saved = manifest
    if (!warning) this.localBackup = undefined
    this.status.textContent = (this.dirty() ? 'Draft saved. New changes are unsaved.' : cloudStatus(record)) + warning
  }
  private async persist() {
    const pkg = this.pkg, manifest = this.manifest
    if (!pkg || !manifest || this.saving || !this.dirty()) return
    if (!this.confirmSave()) return
    const backup = this.localBackup
    const { key, sha256 } = manifest.source
    this.saving = true
    this.status.textContent = 'Saving draft to database…'
    this.render()
    try {
      const record = await this.cloud.save(key, sha256, encodeWheelRig(pkg, manifest), this.remote?.revision ?? null)
      const warning = await this.clearSavedBackup(key, backup)
      if (this.pkg !== pkg) return
      this.completeSave(manifest, record, warning)
    } catch (error) {
      if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not save database draft. Export the rig to keep a copy.')
    } finally {
      if (this.pkg === pkg) { this.saving = false; this.render() }
    }
  }
  private confirmPublish() {
    if (!this.canPublish()) return
    this.confirmation.show('this layered rig', 'This marks the saved revision as published in the database only. The game will not use it yet.')
  }
  private async publish() {
    const pkg = this.pkg, record = this.remote
    if (!pkg || !record || !this.canPublish()) return
    this.saving = true
    this.status.textContent = 'Publishing rig to database…'
    this.render()
    try {
      const published = await this.cloud.publish(record.key, record.sourceSha256, record.revision)
      if (this.pkg !== pkg) return
      this.remote = published
      this.status.textContent = this.dirty() ? 'Saved revision published. New changes are unsaved.' : cloudStatus(published)
    } catch (error) {
      if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not publish layered rig.')
    } finally {
      if (this.pkg === pkg) { this.saving = false; this.render() }
    }
  }
  private download() {
    if (!this.manifest || !this.pkg) return
    try {
      downloadRigArchive(encodeWheelRig(this.pkg, this.manifest), 'racer-rig.wheelrig')
      this.status.textContent = 'Rig download started.'
    } catch (error) { this.status.textContent = rigError(error, 'Could not export rig.') }
  }
  private async removeRig() {
    if (!this.pkg || this.saving || !window.confirm('Discard this device copy? Any saved database rig will remain available.')) return
    const pkg = this.pkg
    this.saving = true
    this.render()
    try { await this.onRemove(this.localBackup) }
    catch (error) { if (this.pkg === pkg) this.status.textContent = rigError(error, 'Could not remove the layered rig.') }
    finally { if (this.pkg === pkg) { this.saving = false; this.render() } }
  }
  clear() {
    this.preview.dispose()
    this.pkg = this.manifest = this.saved = undefined
    this.remote = this.localBackup = undefined
    this.confirmation.hide()
    this.playing = this.solo = this.saving = false
    this.root.hidden = true
  }
}

