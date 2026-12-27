import { createLayeredRigDraftStore, type LayeredRigDraftStore } from '@/infrastructure/storage/layeredRigDraftStore'
import { decodeWheelRig, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import { element } from '@/ui/dom'
import { prepareLayeredRigArtwork, rigArtworkSha256, sameRigArchive } from './racerLayeredRigAssets'
import { RacerLayeredRigWorkspace, type LayeredRigWorkspaceContext } from './racerLayeredRigWorkspace'
import { RacerRigWorkspace, rigError } from './racerRigWorkspace'
import type { RigArtwork } from './racerRigSources'
import type { RacerRigCloudClient, RacerRigCloudRecord } from './racerRigCloudClient'

interface RigCopies {
  readonly local?: Uint8Array<ArrayBuffer> | undefined
  readonly remote?: RacerRigCloudRecord | undefined
  readonly sha256?: string | undefined
}

export class RacerRigWorkspaceHost {
  readonly root = element('div', 'racer-rig-session')
  private readonly flatStatus = element('p', 'admin-status racer-rig-status')
  private readonly notice = element('p', 'admin-status racer-rig-status')
  private readonly flat = new RacerRigWorkspace(this.flatStatus)
  private readonly layered: RacerLayeredRigWorkspace
  private artwork: RigArtwork | undefined
  private version = 0

  constructor(private readonly cloud: RacerRigCloudClient, private readonly store: LayeredRigDraftStore = createLayeredRigDraftStore(),
    private readonly onStatusChanged?: () => void) {
    this.layered = new RacerLayeredRigWorkspace(cloud, store, deviceCopy => this.removeLayered(deviceCopy), onStatusChanged)
    this.notice.setAttribute('role', 'status')
    this.flatStatus.setAttribute('role', 'status')
    this.root.append(this.notice, this.flat.root, this.layered.root)
  }
  get current() { return this.artwork?.key }
  dirty() { return this.flat.dirty() || this.layered.dirty() || this.busy() }
  busy() { return this.layered.busy() }
  stop() { this.flat.stop(); this.layered.stop() }
  clear() {
    this.version++
    this.artwork = undefined
    this.notice.textContent = ''
    this.flat.clear()
    this.layered.clear()
  }
  private warn(message: string) {
    this.notice.textContent = [this.notice.textContent, message].filter(Boolean).join(' ')
  }
  private async readLocal(artwork: RigArtwork, isCurrent: () => boolean) {
    try { return await this.store.load(artwork.key) }
    catch (error) {
      if (isCurrent()) this.warn(rigError(error, 'Could not read device copy.'))
      return undefined
    }
  }
  private async readRemote(artwork: RigArtwork, isCurrent: () => boolean, knownHash?: string): Promise<Pick<RigCopies, 'remote' | 'sha256'>> {
    let sha256 = knownHash
    try {
      sha256 ??= await rigArtworkSha256(artwork)
      if (!isCurrent()) return { sha256 }
      const remote = await this.cloud.read(artwork.key, sha256)
      return { sha256, remote }
    } catch (error) {
      if (isCurrent()) this.warn(`Could not check database rig: ${rigError(error, 'Request failed.')}`)
      return { sha256 }
    }
  }
  private async retireSyncedCopy(artwork: RigArtwork, copies: RigCopies, isCurrent: () => boolean) {
    const { local, remote } = copies
    if (!local || remote?.state !== 'published' || !sameRigArchive(local, remote.bytes)) return local
    try {
      if (await this.store.removeMatching(artwork.key, local, isCurrent)) {
        this.onStatusChanged?.()
        return undefined
      }
      if (isCurrent()) this.warn('A different device copy was kept. Reload artwork to recover it.')
    } catch (error) {
      if (isCurrent()) this.warn(`Device copy cleanup failed: ${rigError(error, 'Remove it manually.')}`)
    }
    return local
  }
  private async recover(artwork: RigArtwork, bytes: Uint8Array, copies: RigCopies, fromCloud: boolean, isCurrent: () => boolean) {
    if (!isCurrent()) return false
    try {
      const pkg = await decodeWheelRig(bytes)
      const images = await prepareLayeredRigArtwork(pkg, artwork, copies.sha256)
      if (!isCurrent()) return false
      const localBackup = fromCloud ? await this.retireSyncedCopy(artwork, copies, isCurrent) : copies.local
      if (!isCurrent()) return false
      this.layered.load(pkg, images, { origin: fromCloud ? 'cloud' : 'local', remote: copies.remote, localBackup })
      this.artwork = artwork
      return true
    } catch (error) {
      if (isCurrent()) {
        this.layered.clear()
        this.warn(`Could not restore ${fromCloud ? 'database rig' : 'device copy'}: ${rigError(error, 'Invalid rig.')}`)
      }
      return false
    }
  }
  async load(artwork: RigArtwork, isCurrent: () => boolean) {
    this.clear()
    const local = await this.readLocal(artwork, isCurrent)
    if (!isCurrent()) return
    const copies = { ...await this.readRemote(artwork, isCurrent), local }
    if (!isCurrent()) return
    if (await this.restoreCopies(artwork, copies, isCurrent)) return
    if (!isCurrent()) return
    await this.flat.load(artwork, isCurrent)
    if (isCurrent()) this.artwork = artwork
  }
  private async restoreCopies(artwork: RigArtwork, copies: RigCopies, isCurrent: () => boolean) {
    const { local, remote } = copies
    if (local && (!remote || !sameRigArchive(local, remote.bytes))) {
      if (await this.recover(artwork, local, copies, false, isCurrent)) return true
    }
    return remote ? this.recover(artwork, remote.bytes, copies, true, isCurrent) : false
  }
  async import(artwork: RigArtwork, pkg: LayeredRigPackage, isCurrent: () => boolean) {
    const images = await prepareLayeredRigArtwork(pkg, artwork)
    if (!isCurrent()) return false
    this.clear()
    const localBackup = await this.readLocal(artwork, isCurrent)
    if (!isCurrent()) return false
    const { remote } = await this.readRemote(artwork, isCurrent, pkg.manifest.source.sha256)
    if (!isCurrent()) return false
    try {
      const context: LayeredRigWorkspaceContext = { origin: 'import', remote, localBackup }
      this.layered.load(pkg, images, context)
      this.artwork = artwork
      return true
    } catch (error) {
      this.layered.clear()
      await this.flat.load(artwork, isCurrent)
      if (isCurrent()) this.artwork = artwork
      throw error
    }
  }
  private async removeLayered(deviceCopy?: Uint8Array<ArrayBuffer>) {
    const artwork = this.artwork, version = this.version
    if (!artwork) return
    if (deviceCopy && !await this.store.removeMatching(artwork.key, deviceCopy, () => version === this.version)) {
      throw new Error('Device copy changed. Reload the artwork and try again.')
    }
    if (version !== this.version) return
    // load() increments the version before it starts asynchronous operations.
    const nextVersion = version + 1
    await this.load(artwork, () => nextVersion === this.version)
  }
  dispose() { this.clear(); this.flat.dispose() }
}
