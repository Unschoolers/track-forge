import { GAME_NAME } from '@/domain/gameBrand'
import { inboxId, type InboxChallengeOrigin } from '@/domain/progression/inboxChallengeOrigin'
import type { AppSnapshot } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import type { RankedPublication } from '@/application/race/rankedRaceFlow'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { Persistence, Preferences, PreferencesStore, TrackStore } from '@/application/ports/storage'
import type { Track, TrackId, Vector2 } from '@/domain/model'
import type { SceneryTransform } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import { isTrackShortCode } from '@/domain/track/trackDiscovery'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import type { TrackLibraryService, TrackMutationResult } from './trackLibraryService'
import { parseSharedTrackImport } from './trackImport'
import { canonicalChallengeTrack, canonicalInboxTrackId, findCanonicalChallengeTrack, selectReceivedChallenge } from './canonicalChallengeTrack'
import type { ReceivedChallengeGhostStore } from './receivedChallengeGhosts'
import type { IncomingTrackImportError } from './incomingTrackImport'

/** Account-bound marketplace import, shared by the modal and transaction owner. */
export interface MarketplaceImportRequest {
  readonly content: string
  readonly owner: string
  readonly epoch: number | undefined
  readonly isCurrent: () => boolean
  readonly shortCode?: string | undefined
  readonly intent?: 'race'
  readonly publication?: RankedPublication
}

interface SharedImportOptions {
  readonly isCurrent?: () => boolean
  readonly onStart?: () => void
  readonly marketplace?: MarketplaceCopyOptions
  readonly inboxOrigin?: InboxChallengeOrigin
}

interface MarketplaceCopyOptions {
  readonly race: boolean
  readonly shortCode: string | undefined
}

export interface MarketplaceRaceCandidate {
  readonly publication: RankedPublication
  readonly localId: TrackId
  readonly owner: string
  readonly epoch: number
}

interface TrackLibraryTransactionsDependencies {
  readonly library: TrackLibraryService
  readonly receivedGhosts?: ReceivedChallengeGhostStore
  readonly localSigner?: () => Promise<string>
  readonly trackStore: TrackStore
  readonly preferencesStore: PreferencesStore
  readonly geometry: TrackGeometryService
  readonly cloudProgress: CloudProgressPort | undefined
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly subscribe: (listener: (state: AppSnapshot) => void) => Unsubscribe
  readonly isDestroyed: () => boolean
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly setRankedCandidate: (candidate: MarketplaceRaceCandidate | undefined) => void
  readonly selectTrackForRace: (id: TrackId) => void
  readonly selectSoloRaceTrack: (track: Track, preferences: Preferences) => void
  readonly applyTrackMutation: (result: TrackMutationResult) => void
}

/** Serialize native, marketplace and editor library transactions across asynchronous writes. */
export class TrackLibraryTransactions {
  private persistencePending = false
  private persistenceSettled: Promise<void> = Promise.resolve()
  private releasePersistence: (() => void) | undefined
  private incomingTrackImports: Promise<void> = Promise.resolve()
  private readonly importAvailabilityWaiters = new Set<() => void>()

  constructor(private readonly dependencies: TrackLibraryTransactionsDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  get pending(): boolean { return this.persistencePending }

  destroy(): void {
    for (const wake of this.importAvailabilityWaiters) wake()
    this.importAvailabilityWaiters.clear()
  }

  /** Import a native file and resolve only after its library write and UI update finish. */
  importIncomingTrack(content: string): Promise<void> {
    const operation = this.incomingTrackImports.then(async () => {
      if (this.dependencies.isDestroyed()) return
      return this.importTrack(content, () => this.shouldPreserveNativeImportUi())
    })
    this.incomingTrackImports = operation.catch((error: unknown) => {
      console.error('Incoming track import failed unexpectedly.', error)
    })
    return operation
  }

  /** Marketplace imports are account-bound and resolve only after the shared import commits. */
  async importMarketplaceTrack(request: MarketplaceImportRequest): Promise<void> {
    const { content, owner, epoch, isCurrent, shortCode, intent, publication } = request
    if (shortCode !== undefined && !isTrackShortCode(shortCode)) throw new Error('Marketplace returned an invalid track code.')
    const cloud = this.dependencies.cloudProgress
    const sameAccount = (): boolean => {
      const account = cloud?.snapshot()
      return Boolean(account?.userId === owner && account.trackBackupsAllowed && cloud?.accountEpoch?.() === epoch)
    }
    const origin = this.state.overlay
    const race = intent === 'race'
    const active = () => !this.dependencies.isDestroyed() && sameAccount() && isCurrent() &&
      (!race || (this.state.mode === 'home' && origin.type === 'track-market' && this.state.overlay === origin))
    const result = await this.importSharedTrack(content, { isCurrent: active, marketplace: { shortCode, race } })
    if (!result.ok) throw new Error(result.message)
    if (!active()) return
    if (race) {
      this.dependencies.setRankedCandidate(!result.track.drift && publication && epoch !== undefined && cloud?.snapshot()?.rankedRacingAllowed
        ? { publication, localId: result.track.id, owner, epoch } : undefined)
      this.dependencies.selectSoloRaceTrack(result.track, this.state.preferences)
    } else this.dependencies.update({ ...this.state, ...this.dependencies.librarySnapshot() })
  }

  /** Only open the exact signed ghost from the current authenticated inbox. */
  async importInboxChallenge(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, messageId: string): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    const origin = this.state.overlay
    const active = () => !this.dependencies.isDestroyed() && isCurrent() && this.state.mode === 'home' &&
      origin.type === 'inbox' && this.state.overlay === origin &&
      cloud?.snapshot()?.userId === owner && cloud.snapshot()?.trackChallengesAllowed === true && cloud.accountEpoch?.() === epoch
    if (!active() || !inboxId(messageId)) throw new Error('Inbox account or screen changed.')
    const result = await this.importSharedTrack(content, { isCurrent: active, inboxOrigin: { id: messageId, owner } })
    if (!result.ok) throw new Error(result.message)
    if (!active()) return
    const challenge = result.track.creatorChallenge
    if (!challenge) throw new Error('Saved challenge ghost unavailable.')
    const preferences: Preferences = { ...this.state.preferences, raceMode: 'ghost', raceLaps: challenge.laps }
    if (!this.dependencies.preferencesStore.save(preferences)) throw new Error('Race preferences could not be saved.')
    this.dependencies.setRankedCandidate(undefined)
    this.dependencies.selectSoloRaceTrack(result.track, preferences)
  }

  private publishedTrack(id: TrackId, shortCode: string) {
    const track = this.dependencies.library.select(id)
    if (!track || isSeededTrack(track) || isSharedTrack(track) || this.dependencies.trackStore.isLegacyDrift?.(id)) return
    return track.shortCode !== shortCode ? track : undefined
  }

  async persistPublishedShortCode(id: TrackId, shortCode: string): Promise<void> {
    if (!isTrackShortCode(shortCode)) return
    await this.waitForImportAvailability()
    if (this.dependencies.isDestroyed()) throw new Error('Track code save was canceled.')
    if (this.persistencePending || this.state.cupPublishing) return this.persistPublishedShortCode(id, shortCode)
    const track = this.publishedTrack(id, shortCode)
    if (!track) return
    const finishPersistence = this.beginPersistence()
    try {
      if (!await this.dependencies.trackStore.save({ ...track, shortCode })) {
        throw new Error('Published track code could not be saved on this device.')
      }
      if (this.state.overlay.type !== 'track-publication') {
        const tracks = this.dependencies.library.list()
        this.dependencies.update({ ...this.state, tracks, ...(this.state.currentTrack?.id === id ? { currentTrack: { ...this.state.currentTrack, shortCode } } : {}) })
      }
    } finally {
      finishPersistence()
    }
  }

  async reportIncomingTrackError(reason: IncomingTrackImportError): Promise<void> {
    await this.waitForImportAvailability()
    if (this.dependencies.isDestroyed()) return
    this.dependencies.update({ ...this.state, notice: this.incomingTrackErrorMessage(reason) })
  }

  private async waitForImportAvailability(): Promise<void> {
    while (!this.dependencies.isDestroyed()) {
      if (this.persistencePending) {
        await this.persistenceSettled
        continue
      }
      if (!this.state.cupPublishing) return
      await this.waitForCupPublication()
    }
  }

  private waitForCupPublication(): Promise<void> {
    return new Promise(resolve => {
      let unsubscribe: Unsubscribe = () => undefined
      const finish = (): void => {
        unsubscribe()
        this.importAvailabilityWaiters.delete(finish)
        resolve()
      }
      this.importAvailabilityWaiters.add(finish)
      unsubscribe = this.dependencies.subscribe(snapshot => {
        if (!snapshot.cupPublishing) finish()
      })
      if (this.dependencies.isDestroyed() || !this.state.cupPublishing) finish()
    })
  }

  private async importSharedTrack(content: string, options: SharedImportOptions = {}): Promise<TrackMutationResult> {
    const { isCurrent = () => !this.dependencies.isDestroyed(), onStart, marketplace, inboxOrigin } = options
    await this.waitForImportAvailability()
    if (this.dependencies.isDestroyed()) return { ok: false, message: 'Track import was canceled.' }
    // Multiple waiters can wake together; only the first may claim the released gate.
    if (this.persistencePending || this.state.cupPublishing) return this.importSharedTrack(content, options)
    if (!isCurrent()) return { ok: false, message: 'Account or marketplace view changed. Retry the download.' }
    // Acquire before parsing: parse/signature verification is asynchronous and must be covered by the same gate as writes.
    const finishPersistence = this.beginPersistence()
    try {
      onStart?.()
      const parsed = await parseSharedTrackImport(content)
      if (!parsed.ok) return parsed
      const track = {
        ...parsed.track,
        ...(parsed.signedSource ? { signedSource: parsed.signedSource } : {}),
        ...(parsed.signedChallengeSource ? { signedChallengeSource: parsed.signedChallengeSource } : {}),
      }
      if (this.dependencies.isDestroyed()) return { ok: false, message: 'Track import was canceled.' }
      if (!isCurrent()) return { ok: false, message: 'Account or marketplace view changed. Retry the download.' }
      if (inboxOrigin && !track.creatorChallenge) return { ok: false, message: 'A saved challenge ghost is required.' }
      if (inboxOrigin) return await this.prepareInboxRace(track, content, inboxOrigin, isCurrent)
      if (marketplace) return await this.prepareMarketplaceCopy(track, marketplace)
      return await this.dependencies.library.importShared(track)
    } finally {
      finishPersistence()
    }
  }

  private async prepareInboxRace(source: Track, content: string, origin: InboxChallengeOrigin, isCurrent: () => boolean): Promise<TrackMutationResult> {
    const store = this.dependencies.receivedGhosts
    if (!store) return { ok: false, message: 'Received ghost storage is unavailable.' }
    if (!source.signedSource || !source.creatorChallenge) return { ok: false, message: 'A signed challenge is required.' }
    const path = this.dependencies.geometry.get(source).path
    const validation = validateTrack(source, path.totalLength, path)
    if (!validation.ready) return { ok: false, message: validation.message }
    const signer = await this.dependencies.localSigner?.()
    const existing = await findCanonicalChallengeTrack(source, this.dependencies.trackStore.list(), signer)
    if (!isCurrent()) return { ok: false, message: 'Inbox account or screen changed.' }
    const canonicalId = existing ? undefined : await canonicalInboxTrackId(source)
    if (!isCurrent()) return { ok: false, message: 'Inbox account or screen changed.' }
    const result = existing ? { ok: true as const, track: existing } : await this.dependencies.library.importShared(canonicalChallengeTrack(source), undefined, canonicalId)
    if (!result.ok) return result
    if (!isCurrent()) return { ok: false, message: 'Inbox account or screen changed.' }
    await store.put({ owner: origin.owner, trackId: result.track.id, messageId: origin.id, content })
    if (!isCurrent()) return { ok: false, message: 'Inbox account or screen changed.' }
    return { ok: true, track: selectReceivedChallenge(result.track, source, origin) }
  }

  private prepareMarketplaceCopy(track: Track, { shortCode, race }: MarketplaceCopyOptions): Persistence<TrackMutationResult> {
    const existing = this.dependencies.library.findMarketplaceCopy(track, shortCode)
    if (race) {
      if (!track.signedSource) return { ok: false, message: 'A community race requires a signed track.' }
      const selected = existing ?? track
      const path = this.dependencies.geometry.get(selected).path
      const validation = validateTrack(selected, path.totalLength, path)
      if (!validation.ready) return { ok: false, message: validation.message }
      if (existing) return { ok: true, track: restorePublicationSceneryAppearance(existing, track) }
    }
    return existing ? { ok: true, track: existing } : this.dependencies.library.importShared(track, shortCode)
  }

  importTrack(content: string, keepUi: boolean | (() => boolean) = false): Promise<void> {
    if (this.dependencies.isDestroyed()) return Promise.resolve()
    const sameAccount = this.accountGuard()
    let keepCurrentUi = typeof keepUi === 'boolean' ? keepUi : false
    let overlay: AppSnapshot['overlay'] | undefined
    return this.importSharedTrack(content, { isCurrent: sameAccount, onStart: () => {
      overlay = this.state.overlay
      keepCurrentUi = typeof keepUi === 'function' ? keepUi() : keepUi
      this.dependencies.update({ ...this.state, notice: keepCurrentUi ? 'Opening track file…' : 'Saving track library…' })
    } }).then(result => {
      if (this.dependencies.isDestroyed() || !sameAccount()) return
      if (keepCurrentUi) {
        this.dependencies.update({
          ...this.state,
          ...(result.ok ? this.dependencies.librarySnapshot() : {}),
          notice: result.ok ? `Imported "${result.track.name}" to your library.` : result.message,
        })
      } else if (result.ok && this.raceImport(result.track, overlay)) {
        this.dependencies.selectTrackForRace(result.track.id)
      } else {
        this.dependencies.applyTrackMutation(result)
      }
    }).catch((error: unknown) => {
      console.error('Incoming track import transaction failed unexpectedly.', error)
      if (!this.dependencies.isDestroyed()) this.dependencies.update({ ...this.state, notice: 'Track import failed. Try opening the file again from Files.' })
    })
  }

  private raceImport(track: Track, overlay: AppSnapshot['overlay'] | undefined) {
    return (track.creatorChallenge || track.drift) && overlay === this.state.overlay &&
      overlay.type === 'track-library' && overlay.purpose === 'race'
  }

  private shouldPreserveNativeImportUi(): boolean {
    return this.state.mode !== 'home' || this.state.overlay.type !== 'none'
  }

  private beginPersistence(): () => void {
    this.persistencePending = true
    this.persistenceSettled = new Promise(resolve => { this.releasePersistence = resolve })
    return () => {
      this.persistencePending = false
      this.releasePersistence?.()
      this.releasePersistence = undefined
    }
  }

  private incomingTrackErrorMessage(reason: IncomingTrackImportError): string {
    if (reason === 'too_many_files') {
      return 'Too many track files were opened at once. Some were not queued; open them again from Files.'
    }
    if (reason === 'too_large') return 'This track file is too large to import. Choose a smaller export.'
    if (reason === 'invalid_encoding') return `This track file has invalid text encoding. Re-export it from ${GAME_NAME}.`
    if (reason === 'read_failed') return 'Could not read this track file. The next queued file will still be checked.'
    return 'Could not open the track file. Try opening it again from Files.'
  }

  private accountGuard() {
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    return () => owner === cloud?.snapshot()?.userId && epoch === cloud?.accountEpoch?.()
  }

  completePersistence<T>(result: Persistence<T>, complete: (value: T) => void): void {
    if (!(result instanceof Promise)) {
      complete(result)
      return
    }
    const finishPersistence = this.beginPersistence()
    const sameAccount = this.accountGuard()
    this.dependencies.update({ ...this.state, notice: 'Saving track library…' })
    void result.then(value => {
      finishPersistence()
      if (!this.dependencies.isDestroyed() && sameAccount()) complete(value)
    }, (error: unknown) => {
      finishPersistence()
      console.error('Track library transaction failed unexpectedly.', error)
      if (!this.dependencies.isDestroyed()) this.dependencies.update({ ...this.state, notice: 'Track library operation failed. Try again.' })
    })
  }
}

type SceneryItem = Vector2 & SceneryTransform & { readonly kind?: SceneryPropKind }

function restoreSceneryItem<T extends SceneryItem>(stored: T, verified: T | undefined): T {
  if (!verified || stored.kind !== verified.kind || stored.x !== verified.x || stored.y !== verified.y) return stored
  const { variant = verified.variant, facing = verified.facing } = stored
  if (variant === stored.variant && facing === stored.facing) return stored
  return { ...stored, ...(variant === undefined ? {} : { variant }), ...(facing === undefined ? {} : { facing }) }
}

function restoreSceneryItems<T extends SceneryItem>(stored: readonly T[], verified: readonly T[]): readonly T[] {
  if (stored.length !== verified.length) return stored
  let restored: T[] | undefined
  for (const [index, item] of stored.entries()) {
    const next = restoreSceneryItem(item, verified[index])
    if (next === item) continue
    restored ??= [...stored]
    restored[index] = next
  }
  return restored ?? stored
}

/** Restore missing appearance for this race from the exact verified publication. */
function restorePublicationSceneryAppearance(stored: Track, verified: Track): Track {
  const trees = restoreSceneryItems(stored.trees, verified.trees)
  const scenery = stored.scenery && verified.scenery ? restoreSceneryItems(stored.scenery, verified.scenery) : stored.scenery
  if (trees === stored.trees && scenery === stored.scenery) return stored
  return { ...stored, trees, ...(scenery ? { scenery } : {}) }
}
