import { isStarterAvatarId, selectedProfileAvatarId } from '@/domain/progression/profileAvatars'
import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { Persistence, PreferencesStore } from '@/application/ports/storage'
import type { TrackLibraryService } from '@/application/library/trackLibraryService'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { normalizeDisplayName } from '@/domain/track/trackCreator'

interface PlayerIdentityDependencies {
  readonly cloudProgress: CloudProgressPort | undefined
  readonly preferencesStore: PreferencesStore
  readonly nearby: Pick<NearbyRace, 'setDisplayName'> | undefined
  readonly library: TrackLibraryService
  readonly createCreatorId: (() => string) | undefined
  readonly isOnline: (() => boolean) | undefined
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly isDestroyed: () => boolean
  readonly cloudBusy: () => boolean
  readonly runCloudMutation: (operation: (cloud: CloudProgressPort) => Promise<void>, settled: () => void) => boolean
  readonly persistencePending: () => boolean
  readonly canRegister: () => boolean
  readonly cloudOwner: () => string | undefined
  readonly isEditorDirty: () => boolean
  readonly persist: <T>(result: Persistence<T>, complete: (value: T) => void) => void
}

/** Owns the account-bound player-name reservation and local creator-credit transaction. */
export class PlayerIdentityCoordinator {
  private pendingCreatorId: string | undefined
  private nameRegistrationKey: string | undefined
  private nameRegistrationPending = false
  private nameRegistrationFailed = false
  private avatarRegistrationKey: string | undefined
  private avatarRegistrationPending = false

  constructor(private readonly dependencies: PlayerIdentityDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  /** One claim per connected account/name; retry transient failures on the next
   * foreground/online follow-up, not on every UI render. */
  registerLocalPlayerName(): void {
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    // Live identity setup must not claim a name or consume a pending starter in a disposable run.
    if (!cloud || !account || account.rehearsal) return
    this.registerLocalAvatar(cloud, account)
    const name = normalizeDisplayName(this.state.preferences.displayName)
    if (!cloud.ensurePlayerName || !name || this.nameRegistrationPending ||
        this.dependencies.cloudBusy() || this.dependencies.persistencePending() || !this.dependencies.canRegister() || cloud.requiresReconnect?.()) return
    const epoch = cloud.accountEpoch?.()
    const key = JSON.stringify([account.userId, epoch, name])
    if (this.nameRegistrationKey === key) return
    this.nameRegistrationKey = key
    this.nameRegistrationPending = true
    this.nameRegistrationFailed = false
    const current = () => !this.dependencies.isDestroyed() && cloud.snapshot()?.userId === account.userId &&
      cloud.accountEpoch?.() === epoch && this.state.preferences.displayName === name
    const applicable = () => current() && this.dependencies.canRegister() && !this.dependencies.persistencePending() && !this.dependencies.cloudBusy()
    void cloud.ensurePlayerName(name).then(accepted => {
      if (!applicable()) {
        this.nameRegistrationKey = undefined
        return
      }
      if (accepted !== name) this.persistPlayerName(accepted, true, current)
    }, (error: unknown) => {
      if (!applicable()) {
        this.nameRegistrationKey = undefined
        return
      }
      const failure = error instanceof CloudHttpError ? error : undefined
      if (failure?.status === 409 || failure?.status === 400) {
        this.dependencies.update({ ...this.state, overlay: { type: 'player-name', draft: name },
          notice: failure.status === 409 ? 'That player name is already taken. Choose another to let friends find you.' :
            'Choose a valid player name to let friends find you.' })
      } else {
        this.nameRegistrationFailed = true
        console.error('Automatic player name registration failed', error)
        this.dependencies.update({ ...this.state, notice: 'Could not register your player name. Retry when connected.' })
      }
    }).finally(() => {
      this.nameRegistrationPending = false
      if (!this.nameRegistrationKey && !this.dependencies.isDestroyed()) queueMicrotask(() => this.registerLocalPlayerName())
    })
  }

  /** Import a device's free starter only into an account that has never selected
   * an avatar. Never overwrite an existing or legacy cloud identity. */
  private registerLocalAvatar(cloud: CloudProgressPort, account: CloudAccount): void {
    const id = this.state.preferences.profileAvatarId
    if (account.accountKind === 'guest') return
    if (!cloud.equipProfileAvatar || !account.progress || (id !== null && !isStarterAvatarId(id)) ||
        !this.avatarImportAvailable(cloud)) return
    const owner = account.userId
    const boundOwner = this.state.preferences.profileAvatarPendingOwner
    if (boundOwner && boundOwner !== owner) return
    if (!boundOwner && !this.saveAvatarPreference({ ...this.state.preferences, profileAvatarPendingOwner: owner })) return
    const epoch = cloud.accountEpoch?.()
    const key = JSON.stringify([owner, epoch, id])
    if (this.avatarRegistrationKey === key) return
    this.avatarRegistrationKey = key
    this.avatarRegistrationPending = true
    const started = this.dependencies.runCloudMutation(async service => {
        const current = service.snapshot()
        if (current?.accountKind === 'guest' ||
            this.dependencies.isDestroyed() || current?.userId !== owner || service.accountEpoch?.() !== epoch ||
            this.state.preferences.profileAvatarPendingOwner !== owner || this.state.preferences.profileAvatarId !== id || !current.progress) return
        if (current.progress.profileAvatarId === undefined && selectedProfileAvatarId(current.progress) === null) {
          if (!service.equipProfileAvatar) throw new Error('Profile avatar changes are unavailable.')
          await service.equipProfileAvatar(id)
        }
        if (this.avatarImportStillCurrent(service, owner, epoch, id)) this.consumeLocalAvatar()
    }, () => { this.avatarRegistrationPending = false })
    if (!started) { this.avatarRegistrationPending = false; this.avatarRegistrationKey = undefined }
  }

  private avatarImportStillCurrent(service: CloudProgressPort, owner: string, epoch: number | undefined, id: string | null | undefined): boolean {
    return !this.dependencies.isDestroyed() && service.snapshot()?.userId === owner && service.accountEpoch?.() === epoch &&
      this.state.preferences.profileAvatarPendingOwner === owner && this.state.preferences.profileAvatarId === id
  }

  private avatarImportAvailable(cloud: CloudProgressPort): boolean {
    return !this.avatarRegistrationPending && !this.dependencies.cloudBusy() && !this.dependencies.persistencePending() &&
      this.dependencies.canRegister() && !cloud.requiresReconnect?.()
  }

  private saveAvatarPreference(preferences: AppSnapshot['preferences']): boolean {
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, notice: 'Could not save your avatar. Try again.' })
      return false
    }
    this.dependencies.update({ ...this.state, preferences })
    return true
  }

  private consumeLocalAvatar(): void {
    const { profileAvatarId: _id, profileAvatarPendingOwner: _owner, ...preferences } = this.state.preferences
    this.saveAvatarPreference(preferences)
  }

  retryPlayerNameRegistration(): void {
    if (!this.avatarRegistrationPending) this.avatarRegistrationKey = undefined
    if (this.nameRegistrationFailed) this.nameRegistrationKey = undefined
    this.nameRegistrationFailed = false
  }

  setPlayerName(value: string, avatarId?: string | null): void {
    const name = normalizeDisplayName(value)
    if (!name) {
      this.dependencies.update({ ...this.state, notice: 'Choose a name of 2–24 letters, numbers or simple punctuation.' })
      return
    }
    const account = this.dependencies.cloudProgress?.snapshot()
    if (account?.rehearsal) {
      const overlay = this.state.overlay
      if (overlay.type === 'player-name' && !overlay.saving) {
        this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: name },
          notice: 'Finish your rehearsal before changing your player name.' })
      }
      return
    }
    const guest = account?.accountKind === 'guest'
    const starter = !guest && !this.state.preferences.displayName && (avatarId === null || isStarterAvatarId(avatarId)) ? avatarId : undefined
    this.reserveOrPersistName(name, starter)
  }

  private reserveOrPersistName(name: string, starter: string | null | undefined): void {
    const cloud = this.dependencies.cloudProgress
    if (cloud?.reservePlayerName && this.dependencies.cloudOwner()) {
      const overlay = this.state.overlay
      if (overlay.type !== 'player-name' || overlay.saving) return
      if (!cloud.snapshot()?.userId || cloud.requiresReconnect?.() || !(this.dependencies.isOnline?.() ?? true)) {
        this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: name, ...(starter === undefined ? {} : { avatarDraft: starter }) }, notice: 'Reconnect to reserve a unique player name.' })
        return
      }
      const owner = cloud.snapshot()?.userId
      const epoch = cloud.accountEpoch?.()
      this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: name, ...(starter === undefined ? {} : { avatarDraft: starter }), saving: true }, notice: null })
      void cloud.reservePlayerName(name).then(accepted => {
        if (this.dependencies.isDestroyed()) return
        if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) {
          this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: name, ...(starter === undefined ? {} : { avatarDraft: starter }) }, notice: 'Account changed. Retry your name.' })
          return
        }
        this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: accepted, ...(starter === undefined ? {} : { avatarDraft: starter }) }, notice: null })
        this.persistPlayerName(accepted, false, () => true, starter)
      }, error => {
        if (this.dependencies.isDestroyed()) return
        this.dependencies.update({ ...this.state, overlay: { ...overlay, draft: name, ...(starter === undefined ? {} : { avatarDraft: starter }) }, notice: error instanceof CloudHttpError && error.status === 409
          ? 'That player name is already taken. Choose another.' : 'Could not reserve your player name. Try again.' })
      })
      return
    }
    this.persistPlayerName(name, false, () => true, starter)
  }

  private persistPlayerName(name: string, quiet = false, current: () => boolean = () => true, avatarId?: string | null): void {
    const id = this.state.preferences.creatorId ?? this.pendingCreatorId ??
      (this.dependencies.createCreatorId ?? (() => crypto.randomUUID()))()
    this.pendingCreatorId = id
    this.dependencies.persist(this.dependencies.library.recredit({ id, name }), result => {
      if (!current()) return
      if (!result.ok) {
        if (quiet) this.nameRegistrationFailed = true
        this.dependencies.update({ ...this.state, notice: 'Could not update track credits. Try again.' })
        return
      }
      const preferences = { ...this.state.preferences, displayName: name, creatorId: id, ...(avatarId === undefined ? {} : { profileAvatarId: avatarId }) }
      if (!this.dependencies.preferencesStore.save(preferences)) {
        if (quiet) this.nameRegistrationFailed = true
        this.dependencies.update({ ...this.state, notice: 'Could not save your player name. Try again.' })
        return
      }
      this.dependencies.nearby?.setDisplayName(name)
      const tracks = this.dependencies.library.list()
      const storedTrack = tracks.find((track) => track.id === this.state.currentTrack?.id)
      const currentTrack = this.reconcileCurrentTrack(storedTrack)
      this.dependencies.update({
        ...this.state,
        preferences,
        tracks,
        currentTrack,
        overlay: this.state.overlay.type === 'player-name' ? this.state.overlay.returnTo ?? { type: 'none' } : this.state.overlay,
        notice: quiet ? null : savedNameNotice(result.count),
      })
    })
  }

  private reconcileCurrentTrack(storedTrack: AppSnapshot['tracks'][number] | undefined): AppSnapshot['currentTrack'] {
    const { currentTrack, mode } = this.state
    if (storedTrack && currentTrack && mode === 'editor' && this.dependencies.isEditorDirty()) {
      return { ...currentTrack, ...(storedTrack.creator ? { creator: storedTrack.creator } : {}) }
    }
    return storedTrack ?? currentTrack
  }

}


function savedNameNotice(count: number): string {
  if (count <= 0) return 'Player name saved.'
  return `Player name saved · ${count} track credit${count === 1 ? '' : 's'} updated.`
}
