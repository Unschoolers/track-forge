import { readSyncScores, type SyncGhostStore } from './personalSyncReconciliation'
import { ghostTrackPrefix, ghostTrackPrefixFromKey } from '@/application/race/ghostReplay'
import { readStorageValue, type KeyValueStore, type TrackStore } from '@/application/ports/storage'
import type { PersonalSyncDiagnostics, CloudProgressPort, PersonalSyncKind, CloudSyncProgress } from './cloudProgressWire'
import { createPersonalSyncDiagnostics } from './personalSyncDiagnostics'
import { canSyncCloudTrack, executePersonalSync, type SyncRevisionSource, type SyncScoreStore, type KindCheckpoint } from './personalSyncRun'
import type { Track } from '@/domain/model'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { belongsToOtherInboxOwner, INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey } from '@/application/library/inboxTrackRetirements'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'

const consentKey = 'trackforge-personal-sync-owner-v1'
const browserLibraryOwnerKey = 'trackforge-browser-library-owner-v1'

/** Private device sync. Conditional saves preserve conflicting local edits.
 * An interactive connection enables device sync. Silent restoration never changes consent. */
export class PersonalSync {
  private readonly kindCheckpoints = new Map<PersonalSyncKind, KindCheckpoint>()
  private diagnosticRun: { owner: string; data: PersonalSyncDiagnostics } | undefined

  diagnostics(owner: string | undefined): PersonalSyncDiagnostics | null {
    return owner && this.diagnosticRun?.owner === owner ? structuredClone(this.diagnosticRun.data) : null
  }
  private clean: { owner: string; epoch: number | undefined; revisions: string } | undefined
  private pending: { owner: string; epoch: number | undefined; recover: boolean; explicit: boolean; promise: Promise<string> } | undefined
  private readonly scores: SyncScoreStore
  private readonly ghosts: SyncGhostStore
  private readonly canApply: () => boolean
  private readonly reconcileInboxTracks: ((owner: string, pinned: ReadonlySet<string>) => Promise<unknown>) | undefined
  private readonly receivedGhosts: ReceivedChallengeGhostStore & SyncRevisionSource | undefined
  private readonly consolidateRetiredTracks: ((merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>) | undefined

  constructor(private readonly cloud: CloudProgressPort, private readonly storage: KeyValueStore,
    private readonly tracks: TrackStore & SyncRevisionSource, { scores, ghosts, canApply, reconcileInboxTracks, receivedGhosts, consolidateRetiredTracks }: { scores: SyncScoreStore; ghosts: SyncGhostStore; canApply: () => boolean; reconcileInboxTracks?: ((owner: string, pinned: ReadonlySet<string>) => Promise<unknown>) | undefined; receivedGhosts?: (ReceivedChallengeGhostStore & SyncRevisionSource) | undefined; consolidateRetiredTracks?: ((merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>) | undefined }) {
    this.scores = scores
    this.ghosts = ghosts
    this.canApply = canApply
    this.reconcileInboxTracks = reconcileInboxTracks
    this.receivedGhosts = receivedGhosts
    this.consolidateRetiredTracks = consolidateRetiredTracks
  }

  private localRevisions(): string | undefined {
    const track = this.tracks.syncRevision?.()
    if (track === undefined) return undefined
    const received = this.receivedGhosts ? this.receivedGhosts.syncRevision?.() : 0
    if (received === undefined) return undefined
    const owner = this.cloud.snapshot()?.userId
    if (!owner) return undefined
    const aliases = this.retirementRevision(owner)
    if (!this.cloud.snapshot()?.personalRecordsAllowed) return JSON.stringify([track, received, aliases])
    const score = this.scores.syncRevision?.(), ghost = this.ghosts.syncRevision?.()
    return score === undefined || ghost === undefined ? undefined : JSON.stringify([track, received, score, ghost, aliases])
  }

  private kindRevision(kind: PersonalSyncKind, owner: string): string | undefined {
    const track = this.tracks.syncRevision?.()
    const revision = kind === 'track' ? (this.receivedGhosts ? this.receivedGhosts.syncRevision?.() : 0)
      : kind === 'score' ? this.scores.syncRevision?.() : this.ghosts.syncRevision?.()
    if (track === undefined || revision === undefined) return undefined
    return JSON.stringify([track, revision, this.retirementRevision(owner)])
  }

  private retirementRevision(owner: string): readonly (string | null)[] {
    return [this.storage.get(INBOX_RETIREMENTS_KEY), this.storage.get(inboxRetirementsForOwnerKey(owner))]
  }

  private rememberKindCheckpoint(kind: PersonalSyncKind, candidate: KindCheckpoint): void {
    if (candidate.local === this.kindRevision(kind, candidate.owner)) this.kindCheckpoints.set(kind, candidate)
  }

  private matchesKindCheckpoint(kind: PersonalSyncKind, candidate: KindCheckpoint): boolean {
    const previous = this.kindCheckpoints.get(kind)
    return previous?.owner === candidate.owner && previous.epoch === candidate.epoch &&
      previous.local === candidate.local && previous.remote === candidate.remote
  }

  /** Only a completed, unchanged local pass proves there is no known local work. */
  needsSync(): boolean {
    if (!this.enabled()) return false
    const revisions = this.localRevisions()
    const owner = this.cloud.snapshot()?.userId
    return revisions === undefined || !this.clean || this.clean.owner !== owner ||
      this.clean.epoch !== this.cloud.accountEpoch?.() || this.clean.revisions !== revisions
  }

  enable(owner: string, source: 'connection' | 'manual' = 'connection'): void {
    const account = this.cloud.snapshot()
    if (this.cloud.rehearsalKey?.() || !account?.trackBackupsAllowed || account.userId !== owner) throw new Error('Cloud account changed or synchronization is unavailable.')
    if (this.cloud.emailOnly) {
      // Local tracks survive sign-out. Switching accounts must not automatically
      // copy the previous player's library. Profile can explicitly authorize it.
      const previous = this.readOwner(browserLibraryOwnerKey) ?? this.readOwner(consentKey)
      if (source === 'connection' && previous !== null && previous !== owner) return
      if (!this.storage.set(browserLibraryOwnerKey, owner)) throw new Error('Could not save the browser library owner.')
    }
    if (!this.storage.set(consentKey, owner)) throw new Error('Could not save sync preference.')
  }

  private readOwner(key: string): string | null {
    const stored = readStorageValue(this.storage, key)
    if (stored === undefined) throw new Error('Could not check the browser library owner.')
    return stored
  }

  disable(): void {
    if (!this.storage.remove(consentKey)) throw new Error('Could not disable device synchronization.')
    this.clean = undefined
    this.kindCheckpoints.clear()
  }

  enabled(): boolean {
    const account = this.cloud.snapshot()
    return Boolean(!this.cloud.rehearsalKey?.() && account?.trackBackupsAllowed && account.userId === this.storage.get(consentKey))
  }

  sync(explicit = false, recoverMissing = false, signal?: AbortSignal, report?: CloudSyncProgress): Promise<string> {
    const owner = this.cloud.snapshot()?.userId
    if (this.pending) return this.joinPendingSync(this.pending, owner, explicit, recoverMissing)
    if (this.cloud.rehearsalKey?.() || !owner || !this.cloud.snapshot()?.trackBackupsAllowed) return Promise.reject(new Error('Cloud track synchronization is disabled.'))
    if (!explicit && !this.enabled()) return Promise.resolve('')
    if (explicit && !recoverMissing) {
      try { this.enable(owner, 'manual') }
      catch (error) { return Promise.reject(error) }
    }
    const epoch = this.cloud.accountEpoch?.()
    const revisions = this.localRevisions()
    this.clean = undefined
    if (recoverMissing) this.kindCheckpoints.clear()
    const diagnostics = createPersonalSyncDiagnostics(explicit, recoverMissing)
    this.diagnosticRun = { owner, data: diagnostics }
    const pending = Promise.resolve().then(async () => {
      const result = await this.run({ owner, epoch, recoverMissing, diagnostics, signal, report })
      if (!recoverMissing && !result.includes('conflict(s)') && revisions !== undefined &&
          revisions === this.localRevisions() && this.cloud.snapshot()?.userId === owner && this.cloud.accountEpoch?.() === epoch) {
        this.clean = { owner, epoch, revisions }
      }
      diagnostics.status = 'completed'
      return result
    }).catch((error: unknown) => {
      diagnostics.status = 'failed'
      throw error
    })
    this.pending = { owner, epoch, recover: recoverMissing, explicit, promise: pending }
    void pending.then(() => { if (this.pending?.promise === pending) this.pending = undefined },
      () => { if (this.pending?.promise === pending) this.pending = undefined })
    return pending
  }

  private joinPendingSync(pending: NonNullable<PersonalSync['pending']>, owner: string | undefined, explicit: boolean, recoverMissing: boolean): Promise<string> {
    if (pending.owner === owner && pending.epoch === this.cloud.accountEpoch?.() &&
        pending.recover === recoverMissing && (!explicit || pending.explicit)) return pending.promise
    return Promise.reject(new Error('Synchronization already in progress; retry when it completes.'))
  }

  private syncScope(kind: PersonalSyncKind, owner: string, driftTrackSync: boolean) {
    const belongsToOther = (track: Track) => belongsToOtherInboxOwner(track, owner)
    if (kind === 'track') return {
      includes: () => true,
      // Read after restoration and inbox consolidation so newly restored rows participate.
      entries: (): [string, unknown][] => this.tracks.list()
        .filter(track => !isSeededTrack(track) && !belongsToOther(track) && canSyncCloudTrack(this.tracks, track, driftTrackSync))
        .map(track => [track.id, track]),
    }

    // A private challenge also owns its record keys, in both sync directions.
    // Unrelated ghosts may outlive a local track, so only exclude known private keys.
    const tracks = this.tracks.list()
    const excludedTracks = tracks.filter(track => track.drift || belongsToOther(track))
    if (kind === 'ghost') {
      const excluded = new Set(excludedTracks.map(ghostTrackPrefix))
      const includes = (key: string) => !excluded.has(ghostTrackPrefixFromKey(key))
      return { includes, entries: () => Object.entries(this.ghosts.cloudRuns()).filter(([key]) => includes(key)) }
    }
    const excluded = new Set<string>(excludedTracks.map(track => track.id))
    const includes = (key: string) => !excluded.has(key)
    const ids = new Set([...tracks.map(track => track.id), ...OFFICIAL_COURSES.map(({ track }) => track.id)])
    const entries = (): [string, unknown][] => {
      const result: [string, unknown][] = []
      for (const id of ids) {
        if (!includes(id)) continue
        const scores = readSyncScores(this.scores, id)
        if (scores.length) result.push([id, scores])
      }
      return result
    }
    return { includes, entries }
  }

  private run({ owner, epoch, recoverMissing, diagnostics, signal, report }: {
    owner: string; epoch: number | undefined; recoverMissing: boolean; diagnostics: PersonalSyncDiagnostics
    signal: AbortSignal | undefined; report: CloudSyncProgress | undefined
  }): Promise<string> {
    const check = () => {
      signal?.throwIfAborted()
      if (this.cloud.rehearsalKey?.() || this.cloud.accountEpoch?.() !== epoch || this.cloud.snapshot()?.userId !== owner ||
          (!recoverMissing && this.storage.get(consentKey) !== owner) || !this.canApply()) {
        throw new Error('Synchronization paused because the account or screen changed.')
      }
    }
    return executePersonalSync({
      owner, epoch, recoverMissing, diagnostics, signal, report, check,
      cloud: this.cloud, storage: this.storage, tracks: this.tracks, scores: this.scores, ghosts: this.ghosts,
      receivedGhosts: this.receivedGhosts, reconcileInboxTracks: this.reconcileInboxTracks,
      consolidateRetiredTracks: this.consolidateRetiredTracks,
      syncScope: (kind, driftTrackSync) => this.syncScope(kind, owner, driftTrackSync),
      kindRevision: kind => this.kindRevision(kind, owner),
      matchesKindCheckpoint: (kind, candidate) => this.matchesKindCheckpoint(kind, candidate),
      rememberKindCheckpoint: (kind, candidate) => this.rememberKindCheckpoint(kind, candidate),
      clearKindCheckpoint: kind => { this.kindCheckpoints.delete(kind) },
    })
  }
}
