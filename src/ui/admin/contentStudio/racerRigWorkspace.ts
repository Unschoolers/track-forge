import { button, createUiSurface, element } from '@/ui/dom'
import { defaultRigProfile, encodeRigProfile, loadRigProfile, moveRigLandmark, rigLandmarks, saveRigProfile, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'
import { createRacerRigStage } from './racerRigStage'
import { createRigHistory } from './racerRigHistory'
import { createRigControls } from './racerRigControls'
import { createRigPreview } from './racerRigPreview'
import type { RigArtwork } from './racerRigSources'

export const firstRigKey = 'src/assets/avatars/s1-yellow-legendary.webp'
export function rigError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export class RacerRigWorkspace {
  readonly root = element('div', 'racer-rig-workspace')
  private readonly history = createRigHistory<RigProfile>(this.root, 'racer-rig', () => this.profile, profile => {
    if (this.playing) this.stop()
    this.applyProfile(profile)
    return true
  })
  private readonly hint = element('p', 'racer-rig-hint')
  private readonly playButton = button('Play idle', 'racer-rig-play', () => this.toggle(), 'tf-menu-action')
  private readonly tapButton = button('Tap reaction', 'racer-rig-tap', () => this.onTap(), 'tf-menu-action')
  private readonly save = button('Save rig', 'racer-rig-save', () => this.persist(), 'tf-menu-action tf-menu-action--primary')
  private readonly reset = button('Reset rig', 'racer-rig-reset', () => this.resetProfile(), 'tf-menu-action')
  private readonly stage = createRacerRigStage(id => this.setJoint(id), (id, x, y) => this.moveJoint(id, x, y), () => this.onTap())
  private readonly preview = createRigPreview(this.stage.canvas, this.stage.image, error => this.previewFailed(error))
  private readonly controls = createRigControls(() => this.profile, () => this.selected, id => { this.setJoint(id); this.stage.focus() }, value => this.update(value))
  private profile = defaultRigProfile(firstRigKey)
  private selected: RigLandmark = 'head'
  private saved = ''
  private playing = false
  private key: string | undefined

  constructor(private readonly status: HTMLElement) {
    const art = element('div', 'racer-rig-art')
    const panels = element('div', 'racer-rig-controls')
    const toolbar = createUiSurface('div', 'racer-rig-row')
    toolbar.append(this.playButton, this.tapButton, this.save)
    const actions = createUiSurface('div', 'racer-rig-row')
    actions.append(this.reset)
    art.append(this.stage.root, this.stage.controls, this.history.tools, this.controls.selection, toolbar, this.status)
    panels.append(this.controls.movement, this.controls.edit, this.controls.gesture, actions, this.hint)
    this.root.append(art, panels)
    this.root.hidden = true
  }

  get current() { return this.key }
  dirty() { return this.key !== undefined && encodeRigProfile(this.profile) !== this.saved }

  private render() {
    this.stage.render(this.profile, this.selected)
    this.controls.render(this.profile, this.selected, this.playing)
    this.playButton.textContent = this.playing ? 'Edit joints' : 'Play idle'
    this.playButton.setAttribute('aria-pressed', String(this.playing))
    this.tapButton.disabled = this.tapButton.hidden = !this.playing
    this.reset.disabled = !this.key
    this.save.disabled = !this.dirty()
    this.hint.textContent = this.playing ? 'Tap the racer or Tap reaction. Idle resumes automatically.' : 'Drag joints to place them. Drafts are saved on this device.'
  }

  private setJoint(id: RigLandmark) { this.selected = id; this.render() }
  private moveJoint(id: RigLandmark, x: number, y: number) { this.update(moveRigLandmark(this.profile, id, x, y)) }
  private update(value: RigProfile) {
    if (value === this.profile) return
    this.history.remember(this.profile)
    this.applyProfile(value)
  }
  private applyProfile(value: RigProfile) {
    this.profile = value
    if (!rigLandmarks(this.profile).some(item => item.id === this.selected)) this.selected = 'head'
    this.preview.intensity(value.intensity)
    this.status.textContent = this.dirty() ? 'Unsaved changes' : ''
    this.render()
  }

  stop() {
    this.preview.stop()
    this.playing = false
    this.stage.preview(false)
    this.render()
  }

  private previewFailed(error: unknown) {
    this.stop()
    this.status.textContent = rigError(error, 'Could not animate this artwork.')
  }

  private toggle() {
    if (this.playing) { this.stop(); return }
    if (!this.key || this.root.hidden) return
    try {
      this.preview.play(this.profile)
      this.playing = true
      this.stage.preview(true)
      this.render()
    } catch (error) { this.previewFailed(error) }
  }

  private onTap() { if (this.playing) this.preview.tap() }
  private resetProfile() {
    if (!this.key) return
    this.stop()
    this.update(defaultRigProfile(this.key))
  }
  private persist() {
    if (!this.key) return
    try {
      saveRigProfile(window.localStorage, this.key, this.profile)
      this.saved = encodeRigProfile(this.profile)
      this.status.textContent = 'Rig saved on this device.'
      this.render()
    } catch (error) { this.status.textContent = rigError(error, 'Could not save rig.') }
  }

  private restore(key: string) {
    this.history.clear()
    this.profile = defaultRigProfile(key)
    this.saved = ''
    try {
      this.profile = loadRigProfile(window.localStorage, key)
      this.saved = encodeRigProfile(this.profile)
      this.status.textContent = ''
    } catch (error) { this.status.textContent = rigError(error, 'Could not restore saved rig.') }
  }

  clear() {
    this.history.clear()
    this.stop()
    this.key = undefined
    this.root.hidden = true
  }

  async load(artwork: RigArtwork, isCurrent: () => boolean) {
    this.stage.image.src = artwork.url
    await this.stage.image.decode()
    if (!isCurrent()) return
    const aspect = this.stage.image.naturalWidth / Math.max(1, this.stage.image.naturalHeight) || .75
    this.stage.root.style.setProperty('--rig-aspect', String(aspect))
    this.key = artwork.key
    this.selected = 'head'
    this.stage.resetView()
    this.restore(artwork.key)
    this.root.hidden = false
    this.render()
  }

  dispose() {
    this.clear()
    this.stage.image.removeAttribute('src')
  }
}
