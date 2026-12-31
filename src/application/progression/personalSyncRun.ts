import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { asTrackId } from '@/domain/model'
import { encodeStoredCourse, isStoredDriftCourse } from '@/domain/track/splitStorage'
import { trackHasDrift } from '@/domain/track/trackCodec'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { createActiveRetirements } from './activeRetirements'
import { createReconciliationContext, ghostRetirement, pruneReconciliationProofs, readSyncScores, type SyncGhostStore, type SyncScoreReader } from './personalSyncReconciliation'
import { recordPersonalSyncMerge } from './personalSyncDiagnostics'
import { recoverCloudInboxRetirements } from './cloudInboxRetirementRecovery'
import { collectPersonalSyncMetadata } from './personalSyncMetadata'
import { settledWindows } from './personalSyncWindows'
import { CloudHttpError } from './cloudHttp'
import { personalHash } from './cloudProgressWire'
import type { CloudProgressPort, CloudSyncProgress, PersonalSyncKind, PersonalSyncItem, PersonalSyncDiagnostics, PersonalSyncRetirement, PersonalSyncDownloadReason, PersonalSyncWrite } from './cloudProgressWire'
import { openPersonalSyncManifest } from './personalSyncManifest'
import { mergePrivateTrack, type TrackMergeContext } from './personalSyncTrackMerge'

export interface SyncRevisionSource { syncRevision?(): number }
export interface SyncScoreStore extends SyncScoreReader, SyncRevisionSource {
  mergeCloudScores(trackId: Track['id'], value: unknown): boolean
}
export interface KindCheckpoint { owner: string; epoch: number | undefined; local: string; remote: string }

interface PersonalSyncRunOptions {
  readonly owner: string
  readonly epoch: number | undefined
  readonly recoverMissing: boolean
  readonly diagnostics: PersonalSyncDiagnostics
  readonly signal: AbortSignal | undefined
  readonly report: CloudSyncProgress | undefined
  readonly cloud: CloudProgressPort
  readonly storage: KeyValueStore
  readonly tracks: TrackStore
  readonly scores: SyncScoreStore
  readonly ghosts: SyncGhostStore
  readonly receivedGhosts: ReceivedChallengeGhostStore | undefined
  readonly check: () => void
  readonly syncScope: (kind: PersonalSyncKind, driftTrackSync: boolean) => { includes(key: string): boolean; entries(): [string, unknown][] }
  readonly kindRevision: (kind: PersonalSyncKind) => string | undefined
  readonly matchesKindCheckpoint: (kind: PersonalSyncKind, candidate: KindCheckpoint) => boolean
  readonly rememberKindCheckpoint: (kind: PersonalSyncKind, candidate: KindCheckpoint) => void
  readonly clearKindCheckpoint: (kind: PersonalSyncKind) => void
  readonly reconcileInboxTracks: ((owner: string, pinned: ReadonlySet<string>) => Promise<unknown>) | undefined
  readonly consolidateRetiredTracks: ((merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>) | undefined
}

type UploadOutcome = { type: 'saved'; hash: string; item: PersonalSyncItem } | { type: 'oversized' }
interface UploadSnapshot { content: string; hash: string }
type EmitProgress = (fraction: number, phase: string) => void

export function canSyncCloudTrack(tracks: TrackStore, track: Track, driftTrackSync: boolean): boolean {
  return !track.drift || (driftTrackSync && tracks.isLegacyDrift?.(track.id) === false)
}

function localSyncSnapshot(tracks: TrackStore, kind: PersonalSyncKind, [key, initialValue]: [string, unknown], driftTrackSync: boolean) {
  if (kind === 'track') {
    const track = tracks.find(asTrackId(key))
    return track && canSyncCloudTrack(tracks, track, driftTrackSync)
      ? { content: JSON.stringify(encodeStoredCourse(track)), value: track } : undefined
  }
  return initialValue === undefined ? undefined : { content: JSON.stringify(initialValue), value: initialValue }
}

function ghostTime(value: unknown): number {
  if (value && typeof value === 'object' && 'time' in value &&
      typeof value.time === 'number' && Number.isFinite(value.time) && value.time > 0) return value.time
  throw new Error('Invalid cloud ghost.')
}

/** One execution owns ephemeral sync counters, checkpoints, and the retirement graph.
 * PersonalSync retains consent, account ownership, and single-flight scheduling. */
class PersonalSyncRun {
  private readonly manifest: ReturnType<typeof openPersonalSyncManifest>
  private readonly listPersonal: NonNullable<CloudProgressPort['listPersonal']>
  private readonly downloadPersonal: NonNullable<CloudProgressPort['downloadPersonal']>
  private readonly uploadPersonal: NonNullable<CloudProgressPort['uploadPersonal']>
  private readonly remoteGhostTimes = new Map<string, number>()
  private readonly mergedScoreHashes = new Map<string, string>()
  private readonly remoteRetirements: PersonalSyncRetirement[] = []
  private readonly protectedLegacyKeys = new Set<string>()
  private readonly pinned = new Set<string>()
  private readonly activeRetirements: ReturnType<typeof createActiveRetirements>
  private readonly reconciliationContext: ReturnType<typeof createReconciliationContext>
  private readonly trackMergeContext: TrackMergeContext
  private uploaded = 0
  private downloaded = 0
  private conflicts = 0
  private driftTrackSync = false
  private readonly oversized: Partial<Record<PersonalSyncKind, number>> = {}

  constructor(private readonly options: PersonalSyncRunOptions) {
    const { cloud, storage, owner, tracks, scores, ghosts, receivedGhosts, diagnostics, recoverMissing, check } = options
    if (!cloud.listPersonal || !cloud.uploadPersonal || !cloud.downloadPersonal) throw new Error('Private sync unavailable.')
    this.manifest = openPersonalSyncManifest(storage, owner, diagnostics, check)
    this.listPersonal = cloud.listPersonal.bind(cloud)
    this.downloadPersonal = cloud.downloadPersonal.bind(cloud)
    this.uploadPersonal = cloud.uploadPersonal.bind(cloud)
    this.activeRetirements = createActiveRetirements({
      owner, storage, tracks, pinned: this.pinned, remoteRetirements: () => this.remoteRetirements,
    })
    this.reconciliationContext = createReconciliationContext({
      owner, storage, tracks, scores, ghosts, receivedGhosts, pinned: this.pinned,
      remoteRetirements: this.remoteRetirements, protectedVersions: this.manifest.protectedVersions,
      activeRetirements: this.activeRetirements,
    })
    this.trackMergeContext = {
      owner, storage, tracks, receivedGhosts, recoverMissing, diagnostics, check,
      baseline: this.manifest.baseline, pinned: this.pinned, protectedLegacyKeys: this.protectedLegacyKeys,
      activeRetirements: this.activeRetirements,
    }
  }

  private async listLatest(kind: PersonalSyncKind): Promise<Map<string, PersonalSyncItem>> {
    const { check, diagnostics, signal } = this.options
    const metadata = await collectPersonalSyncMetadata(kind, { listPersonal: this.listPersonal, check, diagnostics, signal })
    if (kind === 'track') {
      this.driftTrackSync = metadata.driftTrackSync
      for (const row of metadata.retirements) this.remoteRetirements.push(row)
      for (const trackId of metadata.pinned) this.pinned.add(trackId)
    }
    return metadata.latest
  }

  private async restoreRetiredTracks(): Promise<void> {
    if (!this.remoteRetirements.length) return
    const { cloud, owner, storage, tracks, receivedGhosts, consolidateRetiredTracks, diagnostics, signal, check } = this.options
    const downloadReplay = cloud.downloadReceivedReplay?.bind(cloud)
    await recoverCloudInboxRetirements({
      owner, storage, tracks,
      ...(receivedGhosts ? { received: receivedGhosts } : {}),
      ...(downloadReplay ? { downloadReplay: async (reference: NonNullable<PersonalSyncRetirement['replay']>) => {
        const content = await downloadReplay(reference, signal)
        diagnostics.receivedReplayDownloads++
        return content
      } } : {}), check,
      ...(consolidateRetiredTracks ? { consolidate: consolidateRetiredTracks } : {}),
    }, this.remoteRetirements)
  }

  private async downloadReason(kind: PersonalSyncKind, item: PersonalSyncItem): Promise<PersonalSyncDownloadReason | undefined> {
    const stats = this.options.diagnostics.kinds[kind]
    const { pending, seen, reconciled, protectedVersions } = this.manifest
    if (this.options.recoverMissing) return 'explicitRecovery'
    if (pending[kind].has(item.key)) return 'pendingWrite'
    if (!seen.has(item.id)) return 'newVersion'
    const context = await this.reconciliationContext(kind, item)
    const previous = reconciled[kind].get(item.id)
    if (context !== previous) return previous === undefined ? 'reconciliationMissing' : 'reconciliationChanged'
    if (context !== undefined) {
      stats.skippedReconciled++
      if (kind === 'track' && protectedVersions.has(item.id)) this.protectedLegacyKeys.add(item.key)
    } else {
      stats.skippedSeen++
    }
    return undefined
  }

  private recordMerge(kind: 'score' | 'ghost', before: number | undefined, after: number | undefined): void {
    const stats = this.options.diagnostics.kinds[kind]
    if (recordPersonalSyncMerge(stats, before, after) === 'restored') this.downloaded++
  }

  private async rememberReconciliation(kind: PersonalSyncKind, item: PersonalSyncItem): Promise<void> {
    const { kindRevision, check } = this.options
    const { reconciled, protectedVersions } = this.manifest
    const revision = kindRevision(kind)
    const context = await this.reconciliationContext(kind, item)
    check()
    if (context === undefined || revision === undefined || revision !== kindRevision(kind)) {
      reconciled[kind].delete(item.id)
      if (kind === 'track') protectedVersions.delete(item.id)
    } else {
      reconciled[kind].set(item.id, context)
      if (kind === 'track' && this.protectedLegacyKeys.has(item.key)) protectedVersions.add(item.id)
    }
  }

  private async fetchRemoteItem(kind: PersonalSyncKind, item: PersonalSyncItem) {
    this.options.check()
    const reason = await this.downloadReason(kind, item)
    return reason ? this.downloadRemoteItem(kind, item, reason) : undefined
  }

  private async downloadRemoteItem(kind: PersonalSyncKind, item: PersonalSyncItem, reason: PersonalSyncDownloadReason) {
    const { check, diagnostics, signal } = this.options
    check()
    const stats = diagnostics.kinds[kind]
    stats.downloadReasons[reason]++
    const value = await this.downloadPersonal(kind, item.id, signal, item.key)
    stats.payloadDownloads++
    stats.payloadChars += value.content.length
    if (value.key !== item.key || value.hash !== item.hash || value.drift !== item.drift) throw new Error('Cloud sync item changed.')
    return { decoded: JSON.parse(value.content) as unknown }
  }

  private async mergeScore(item: PersonalSyncItem, decoded: unknown): Promise<UploadSnapshot | undefined> {
    const { scores, check } = this.options
    const retired = (await this.activeRetirements()).get(item.key)
    check()
    const before = scores.syncRevision?.()
    if (!scores.mergeCloudScores(retired?.canonicalId ?? asTrackId(item.key), decoded)) throw new Error('Could not merge cloud scores.')
    this.recordMerge('score', before, scores.syncRevision?.())
    if (retired || this.options.recoverMissing) return undefined
    const content = JSON.stringify(readSyncScores(scores, asTrackId(item.key)))
    const hash = await personalHash(content)
    this.mergedScoreHashes.set(item.id, hash)
    return { content, hash }
  }

  private async mergeGhost(item: PersonalSyncItem, decoded: unknown): Promise<number> {
    const { ghosts, check } = this.options
    const retiredKey = ghostRetirement(await this.activeRetirements(), item.key)?.ghostKeys[item.key]
    check()
    const time = ghostTime(decoded)
    const before = ghosts.syncRevision?.()
    if (!ghosts.mergeCloudRun(retiredKey ?? item.key, decoded)) throw new Error('Could not restore cloud ghost: device storage may be full.')
    this.recordMerge('ghost', before, ghosts.syncRevision?.())
    this.remoteGhostTimes.set(item.id, time)
    return time
  }

  private async improvesCloudGhost(item: PersonalSyncItem, local: unknown): Promise<boolean> {
    const localTime = ghostTime(local)
    let remoteTime = this.remoteGhostTimes.get(item.id)
    // Seen versions can outlive their local replay. Compare the current cloud
    // version before replacing it even if the regular merge pass skipped it.
    if (remoteTime === undefined) {
      const { decoded } = await this.downloadRemoteItem('ghost', item, 'ghostComparison')
      remoteTime = await this.mergeGhost(item, decoded)
    }
    return localTime < remoteTime
  }

  private async mergeDownloaded(kind: PersonalSyncKind, item: PersonalSyncItem, decoded: unknown, conflicted: Set<string>): Promise<boolean> {
    if (kind === 'track') {
      if (!item.drift && trackHasDrift(decoded)) return true
      if (item.drift && !isStoredDriftCourse(decoded, item.key)) throw new Error('Invalid cloud Drift track.')
      const outcome = await mergePrivateTrack(this.trackMergeContext, item, decoded)
      if (outcome === 'conflict') {
        this.conflicts++
        conflicted.add(item.key)
        return false
      }
      if (outcome === 'restored') this.downloaded++
    } else if (kind === 'score') {
      await this.mergeScore(item, decoded)
    } else {
      await this.mergeGhost(item, decoded)
    }
    return true
  }

  private async mergeRemote(kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>, conflicted: Set<string>, emit: EmitProgress, label: string): Promise<void> {
    const { check } = this.options
    const { seen, checkpoint } = this.manifest
    const candidates = [...latest.values()]
    let checked = 0
    // Tracks can carry much larger payloads; bound memory and network pressure.
    for await (const { item, value } of settledWindows(candidates, kind === 'track' ? 2 : 4, item => this.fetchRemoteItem(kind, item))) {
      emit(.5 * checked++ / candidates.length, `Checking ${label} · ${checked}/${candidates.length}`)
      check()
      if (!value) continue
      if (!await this.mergeDownloaded(kind, item, value.decoded, conflicted)) continue
      await this.rememberReconciliation(kind, item)
      seen.add(item.id)
      checkpoint()
    }
  }

  private async sendLocalItem(kind: PersonalSyncKind, entry: [string, unknown], latest: Map<string, PersonalSyncItem>, conflicted: ReadonlySet<string>): Promise<UploadOutcome | undefined> {
    const { check, tracks } = this.options
    const { pending, checkpoint } = this.manifest
    const [itemKey] = entry
    check()
    if (conflicted.has(itemKey) || (kind === 'track' && this.protectedLegacyKeys.has(itemKey))) return undefined
    // Editable tracks are rechecked at the write boundary and stay serial.
    // Scores and ghosts are immutable snapshots for this pass.
    const snapshot = localSyncSnapshot(tracks, kind, entry, this.driftTrackSync)
    if (!snapshot) return undefined
    const { content, value } = snapshot
    const hash = await personalHash(content)
    check()
    if (kind === 'track' && localSyncSnapshot(tracks, kind, entry, this.driftTrackSync)?.content !== content) throw new Error('Local track changed during sync; retry.')
    const remote = latest.get(itemKey)
    const upload = remote ? await this.reconcileUpload(remote, kind, { content, hash }, value) : { content, hash }
    check()
    if (!upload) {
      if (pending[kind].delete(itemKey)) checkpoint()
      return undefined
    }
    pending[kind].set(itemKey, upload.hash)
    checkpoint()
    return this.uploadSnapshot(kind, itemKey, upload, { previous: remote, drift: kind === 'track' && trackHasDrift(value) })
  }

  private async reconcileUpload(remote: PersonalSyncItem, kind: PersonalSyncKind, local: UploadSnapshot, value: unknown): Promise<UploadSnapshot | undefined> {
    if (remote.hash === local.hash) return undefined
    if (kind === 'track' && Boolean(remote.drift) !== trackHasDrift(value)) return undefined
    if (kind === 'ghost' && !await this.improvesCloudGhost(remote, value)) return undefined
    // A seen score version can outlive the local bank. Only replace it with
    // the exact merged snapshot, even if another tab wrote during this pass.
    if (kind === 'score' && this.mergedScoreHashes.get(remote.id) !== local.hash) {
      const { decoded } = await this.downloadRemoteItem(kind, remote, 'reconciliationChanged')
      const merged = await this.mergeScore(remote, decoded)
      return merged?.hash === remote.hash ? undefined : merged
    }
    return local
  }

  private async uploadSnapshot(
    kind: PersonalSyncKind, key: string, snapshot: UploadSnapshot, details: { previous?: PersonalSyncItem | undefined; drift: boolean },
  ): Promise<UploadOutcome> {
    const { check, signal } = this.options
    const baseHash = details.previous?.hash ?? null
    const write: PersonalSyncWrite = details.drift ? { baseHash, drift: true } : baseHash
    try {
      const item = await this.uploadPersonal(kind, key, snapshot.content, signal, write)
      return { type: 'saved', hash: snapshot.hash, item }
    } catch (error) {
      check()
      if (!(error instanceof CloudHttpError) || error.status !== 413) throw error
      return { type: 'oversized' }
    }
  }

  private async uploadLocal(kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>, conflicted: Set<string>, entries: [string, unknown][], progress: { emit: EmitProgress; label: string }): Promise<void> {
    const { check, diagnostics } = this.options
    const { emit, label } = progress
    const { pending, seen, baseline, checkpoint } = this.manifest
    let pushed = 0
    const send = (entry: [string, unknown]) => this.sendLocalItem(kind, entry, latest, conflicted)
    for await (const { item: [itemKey], value: outcome } of settledWindows(entries, kind === 'track' ? 1 : 2, send)) {
      emit(.5 + .5 * pushed++ / entries.length, `Synchronizing ${label} · ${pushed}/${entries.length}`)
      check()
      if (!outcome) continue
      if (outcome.type === 'oversized') {
        // Confirmed rejection cannot have created a remote version.
        pending[kind].delete(itemKey)
        checkpoint()
        this.oversized[kind] = (this.oversized[kind] ?? 0) + 1
        continue
      }
      const { item, hash } = outcome
      if (item.key !== itemKey || item.hash !== hash) throw new Error('Invalid cloud sync acknowledgement.')
      seen.add(item.id)
      if (kind === 'track') baseline.set(itemKey, hash)
      pending[kind].delete(itemKey)
      this.uploaded++
      diagnostics.kinds[kind].uploaded++
      checkpoint()
    }
  }

  private async syncKind(kind: PersonalSyncKind, index: number, latest: Map<string, PersonalSyncItem>, kindCount: number): Promise<void> {
    const { owner, epoch, report, check, recoverMissing, diagnostics, kindRevision, matchesKindCheckpoint, rememberKindCheckpoint, clearKindCheckpoint, reconcileInboxTracks } = this.options
    const { pending, reconciled, protectedVersions, reconcilePending, checkpoint } = this.manifest
    const label = kind === 'track' ? 'tracks' : kind === 'score' ? 'records' : 'ghosts'
    const emit = (fraction: number, phase: string) => report?.((index + fraction) / kindCount, phase)
    check()
    emit(0, `Checking ${label}`)
    reconcilePending(kind, latest)
    // Score and ghost destinations depend on the same remote retirement graph as tracks.
    const remote = await personalHash(JSON.stringify([[...latest.values()].map(({ id, key, hash, createdAt, drift }) => [id, key, hash, createdAt, drift]),
      this.remoteRetirements, this.driftTrackSync]))
    check()
    const local = kindRevision(kind)
    const candidate = local === undefined ? undefined : { owner, epoch, local, remote }
    if (!recoverMissing && candidate && !pending[kind].size && matchesKindCheckpoint(kind, candidate)) {
      diagnostics.kinds[kind].kindCheckpointHit = true
      emit(1, `Synchronized ${label}`)
      return
    }
    clearKindCheckpoint(kind)
    const scope = this.options.syncScope(kind, this.driftTrackSync)
    for (const key of latest.keys()) if (!scope.includes(key)) latest.delete(key)
    const conflicted = new Set<string>()
    if (pruneReconciliationProofs(latest, reconciled[kind], kind === 'track' ? protectedVersions : undefined)) checkpoint()
    await this.mergeRemote(kind, latest, conflicted, emit, label)
    if (kind === 'track') {
      check()
      await this.restoreRetiredTracks()
      await reconcileInboxTracks?.(owner, this.pinned)
      check()
    }
    if (recoverMissing) return // Explicit recovery never pushes local data.
    await this.uploadLocal(kind, latest, conflicted, scope.entries(), { emit, label })
    check()
    if (candidate && !conflicted.size && !pending[kind].size && !this.oversized[kind]) {
      rememberKindCheckpoint(kind, candidate)
    }
    emit(1, `Synchronized ${label}`)
  }

  async execute(): Promise<string> {
    const { cloud, report } = this.options
    const kinds: PersonalSyncKind[] = cloud.snapshot()?.personalRecordsAllowed ? ['track', 'score', 'ghost'] : ['track']
    // Listings are read-only; settle them together, but apply track retirements
    // before records and ghosts resolve their destination keys.
    report?.(0, 'Checking library')
    let index = 0
    for await (const { item: kind, value: latest } of settledWindows(kinds, kinds.length, kind => this.listLatest(kind))) {
      await this.syncKind(kind, index++, latest, kinds.length)
    }
    const conflictSummary = this.conflicts ? ` ${this.conflicts} track conflict(s); local and cloud edits retained separately; manual resolution required.` : ''
    const summary = `${this.uploaded} uploaded, ${this.downloaded} restored.${conflictSummary}`
    if (Object.keys(this.oversized).length) {
      const failed = (['track', 'score', 'ghost'] as const)
        .filter(kind => this.oversized[kind])
        .map(kind => `${this.oversized[kind] ?? 0} ${kind} item(s)`)
        .join(', ')
      throw new Error(`Cloud sync partially completed: ${summary} HTTP 413 prevented uploading ${failed}. Your local data is intact.`)
    }
    return `Cloud sync: ${summary}`
  }
}

export async function executePersonalSync(options: PersonalSyncRunOptions): Promise<string> {
  return new PersonalSyncRun(options).execute()
}
