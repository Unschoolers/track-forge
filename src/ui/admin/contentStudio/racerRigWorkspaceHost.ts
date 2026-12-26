import { createLayeredRigDraftStore } from '@/infrastructure/storage/layeredRigDraftStore'
import { decodeWheelRig, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import { element } from '@/ui/dom'
import { prepareLayeredRigArtwork } from './racerLayeredRigAssets'
import { RacerLayeredRigWorkspace } from './racerLayeredRigWorkspace'
import { RacerRigWorkspace, rigError } from './racerRigWorkspace'
import type { RigArtwork } from './racerRigSources'

export class RacerRigWorkspaceHost {
  readonly root = element('div', 'racer-rig-session')
  private readonly flatStatus = element('p', 'admin-status racer-rig-status')
  private readonly notice = element('p', 'admin-status racer-rig-status')
  private readonly flat = new RacerRigWorkspace(this.flatStatus)
  private readonly store = createLayeredRigDraftStore()
  private readonly layered = new RacerLayeredRigWorkspace(this.store, () => this.removeLayered())
  private artwork: RigArtwork | undefined
  private version = 0

  constructor() {
    this.notice.setAttribute('role', 'status')
    this.flatStatus.setAttribute('role', 'status')
    this.root.append(this.notice, this.flat.root, this.layered.root)
  }
  get current() { return this.artwork?.key }
  dirty() { return this.flat.dirty() || this.layered.dirty() }
  stop() { this.flat.stop(); this.layered.stop() }
  clear() {
    this.version++
    this.artwork = undefined
    this.notice.textContent = ''
    this.flat.clear()
    this.layered.clear()
  }
  async load(artwork: RigArtwork, isCurrent: () => boolean) {
    this.clear()
    try {
      const bytes = await this.store.load(artwork.key)
      if (!isCurrent()) return
      if (bytes) {
        const pkg = await decodeWheelRig(bytes)
        const images = await prepareLayeredRigArtwork(pkg, artwork)
        if (!isCurrent()) return
        this.layered.load(pkg, images, true)
        this.artwork = artwork
        return
      }
    } catch (error) {
      if (!isCurrent()) return
      this.layered.clear()
      this.notice.textContent = `${rigError(error, 'Could not restore layered rig.')} Using original artwork.`
    }
    if (!isCurrent()) return
    await this.flat.load(artwork, isCurrent)
    if (isCurrent()) this.artwork = artwork
  }
  async import(artwork: RigArtwork, pkg: LayeredRigPackage, isCurrent: () => boolean) {
    const images = await prepareLayeredRigArtwork(pkg, artwork)
    if (!isCurrent()) return false
    this.clear()
    try {
      this.layered.load(pkg, images, false)
      this.artwork = artwork
      return true
    } catch (error) {
      this.layered.clear()
      await this.flat.load(artwork, isCurrent)
      if (isCurrent()) this.artwork = artwork
      throw error
    }
  }
  private async removeLayered() {
    const artwork = this.artwork, version = this.version
    if (!artwork) return
    await this.store.remove(artwork.key)
    if (version !== this.version) return
    this.clear()
    const token = this.version
    const current = () => token === this.version
    await this.flat.load(artwork, current)
    if (current()) this.artwork = artwork
  }
  dispose() { this.clear(); this.flat.dispose() }
}
