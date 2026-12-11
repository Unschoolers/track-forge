import type { KeyValueStore, TrackStore, ScoreStore } from '@/application/ports/storage'
import type { PersonalSyncRetirement, PersonalSyncDiagnostics, PersonalSyncDownloadCounts } from './cloudProgressWire'
import { recoverCloudInboxRetirements } from './cloudInboxRetirementRecovery'
import { settledWindows } from './personalSyncWindows'
import type { CloudProgressPort, PersonalSyncItem, PersonalSyncKind, CloudSyncProgress } from './cloudProgress'
import { personalHash } from './cloudProgress'
import { asTrackId, type Track } from '@/domain/model'
import { decodeTrack, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey, readAccountInboxRetirements, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { challengeCourseLayout, hashCourseLayout, matchingChallengeCourse, signedCourseFingerprint, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { GhostRun } from '@/application/race/ghostReplay'
import { CloudHttpError } from './cloudHttp'

interface SyncRevisionSource { syncRevision?(): number }
interface KindCheckpoint { owner: string; epoch: number | undefined; local: string; remote: string }

interface SyncScoreStore extends Pick<ScoreStore, 'forTrack'>, SyncRevisionSource {
  mergeCloudScores(trackId: Track['id'], value: unknown): boolean
}
interface SyncGhostStore extends SyncRevisionSource {
  cloudRuns(): Readonly<Record<string, GhostRun>>
  mergeCloudRun(key: string, value: unknown): boolean
}

const consentKey = 'trackforge-personal-sync-owner-v1'
type PendingWrites = Partial<Record<PersonalSyncKind, Record<string, string>>>
type UploadOutcome = { type: 'saved'; hash: string; item: PersonalSyncItem } | { type: 'oversized' }
function decodeManifest(raw: string | null | undefined): Manifest {
  const manifest: Manifest = JSON.parse(raw ?? '{"seen":[],"tracks":{}}')
  if (!manifest || !Array.isArray(manifest.seen) || !manifest.seen.every(id => typeof id === 'string') ||
      !manifest.tracks || typeof manifest.tracks !== 'object' ||
      (manifest.pendingWrites !== undefined && (!manifest.pendingWrites || typeof manifest.pendingWrites !== 'object' || Array.isArray(manifest.pendingWrites)))) {
    throw new Error('Invalid sync checkpoint; local data kept.')
  }
  return manifest
}

interface Manifest { seen: string[]; tracks: Record<string, string>; pendingTracks?: Record<string, string>; pendingWrites?: PendingWrites; retirementReceipts?: Record<string, string> }
function readHashes(value: unknown): Map<string, string> {
  if (value === undefined) return new Map()
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sync checkpoint; local data kept.')
  const hashes = new Map<string, string>()
  for (const [key, hash] of Object.entries(value)) {
    if (!key || key.length > 512 || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid sync checkpoint; local data kept.')
    hashes.set(key, hash)
  }
  return hashes
}

/** Private device sync. Conditional saves preserve conflicting local edits.
 * Interactive Google connection authorizes device sync; silent restoration never changes consent. */
export class PersonalSync {
  private lastDiagnostics: { owner: string; value: PersonalSyncDiagnostics } | undefined
  private readonly kindCheckpoints = new Map<PersonalSyncKind, KindCheckpoint>()
  private clean: { owner: string; epoch: number | undefined; revisions: string } | undefined
  private pending: { owner: string; epoch: number | undefined; recover: boolean; explicit: boolean; promise: Promise<string> } | undefined
  constructor(private readonly cloud: CloudProgressPort, private readonly storage: KeyValueStore,
    private readonly tracks: TrackStore & SyncRevisionSource, private readonly scores: SyncScoreStore,
    private readonly ghosts: SyncGhostStore, private readonly canApply: () => boolean,
    private readonly reconcileInboxTracks?: (owner: string, pinned: ReadonlySet<string>) => Promise<unknown>,
    private readonly receivedGhosts?: ReceivedChallengeGhostStore & SyncRevisionSource,
    private readonly consolidateRetiredTracks?: (merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>) {}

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

  enable(owner: string): void {
    const account = this.cloud.snapshot()
    if (!account?.trackBackupsAllowed || account.userId !== owner) throw new Error('Cloud account changed or synchronization is unavailable.')
    if (!this.storage.set(consentKey, owner)) throw new Error('Could not save sync preference.')
  }

  disable(): void {
    if (!this.storage.remove(consentKey)) throw new Error('Could not disable device synchronization.')
    this.clean = undefined
    this.kindCheckpoints.clear()
  }

  enabled(): boolean {
    const account = this.cloud.snapshot()
    return Boolean(account?.trackBackupsAllowed && account.userId === this.storage.get(consentKey))
  }

  diagnosticsFor(owner: string | undefined): PersonalSyncDiagnostics | null {
    return owner && this.lastDiagnostics?.owner === owner ? structuredClone(this.lastDiagnostics.value) : null
  }

  sync(explicit = false, recoverMissing = false, signal?: AbortSignal, report?: CloudSyncProgress): Promise<string> {
    const owner = this.cloud.snapshot()?.userId
    if (this.pending) return this.joinPendingSync(this.pending, owner, explicit, recoverMissing)
    if (!owner || !this.cloud.snapshot()?.trackBackupsAllowed) return Promise.reject(new Error('Cloud track synchronization is disabled.'))
    if (!explicit && !this.enabled()) return Promise.resolve('')
    if (explicit && !recoverMissing) {
      try { this.enable(owner) }
      catch (error) { return Promise.reject(error) }
    }
    const epoch = this.cloud.accountEpoch?.()
    const counts = (): PersonalSyncDownloadCounts => ({ unseen: 0, recovery: 0, pending: 0, pinned: 0, inboxCourse: 0, retirementAlias: 0, skippedSeen: 0, skippedCheckpoint: 0 })
    const diagnostics: PersonalSyncDiagnostics = {
      startedAt: Date.now(), status: 'running', mode: recoverMissing ? 'recovery' : explicit ? 'manual' : 'automatic',
      kinds: { track: counts(), score: counts(), ghost: counts() },
    }
    this.lastDiagnostics = { owner, value: diagnostics }
    const revisions = this.localRevisions()
    this.clean = undefined
    if (recoverMissing) this.kindCheckpoints.clear()
    const pending = Promise.resolve().then(async () => {
      const result = await this.run(owner, epoch, recoverMissing, signal, report, !explicit, diagnostics)
      diagnostics.status = 'completed'
      if (!recoverMissing && !result.includes('conflict(s)') && revisions !== undefined &&
          revisions === this.localRevisions() && this.cloud.snapshot()?.userId === owner && this.cloud.accountEpoch?.() === epoch) {
        this.clean = { owner, epoch, revisions }
      }
      return result
    })
    this.pending = { owner, epoch, recover: recoverMissing, explicit, promise: pending }
    void pending.then(() => { if (this.pending?.promise === pending) this.pending = undefined },
      () => { diagnostics.status = 'failed'; if (this.pending?.promise === pending) this.pending = undefined })
    return pending
  }

  private joinPendingSync(pending: NonNullable<PersonalSync['pending']>, owner: string | undefined, explicit: boolean, recoverMissing: boolean): Promise<string> {
    if (pending.owner === owner && pending.epoch === this.cloud.accountEpoch?.() &&
        pending.recover === recoverMissing && (!explicit || pending.explicit)) return pending.promise
    return Promise.reject(new Error('Synchronization already in progress; retry when it completes.'))
  }

  private localSyncEntries(kind: PersonalSyncKind, owner: string): [string, unknown][] {
    const allTracks = this.tracks.list()
    switch (kind) {
      case 'track': return allTracks.filter(track => !isSeededTrack(track) && (!track.inboxChallengeOrigin || track.inboxChallengeOrigin.owner === owner)).map(track => [track.id, track])
      case 'score': return [...new Set([...allTracks.map(track => track.id), ...OFFICIAL_COURSES.map(({ track }) => track.id)])]
        .map(id => [id, this.scores.forTrack(id)] as [string, unknown]).filter(([, value]) => Array.isArray(value) && value.length > 0)
      case 'ghost': return Object.entries(this.ghosts.cloudRuns())
    }
  }

  private async run(owner: string, epoch: number | undefined, recoverMissing: boolean, signal?: AbortSignal, report?: CloudSyncProgress, incremental = false, diagnostics?: PersonalSyncDiagnostics): Promise<string> {
    const cloud = this.cloud
    if (!cloud.listPersonal || !cloud.uploadPersonal || !cloud.downloadPersonal) throw new Error('Private sync unavailable.')
    const key = `trackforge-personal-sync-manifest-v1:${owner}`
    const manifest = decodeManifest(this.storage.get(key))
    const seen = new Set(manifest.seen)
    const baseline = readHashes(manifest.tracks)
    const retirementReceipts = new Map(Object.entries(manifest.retirementReceipts ?? {}))
    const pending: Record<PersonalSyncKind, Map<string, string>> = {
      track: readHashes(manifest.pendingWrites?.track ?? manifest.pendingTracks),
      score: readHashes(manifest.pendingWrites?.score),
      ghost: readHashes(manifest.pendingWrites?.ghost),
    }
    let uploaded = 0, downloaded = 0, conflicts = 0
    const oversized: Partial<Record<PersonalSyncKind, number>> = {}
    const check = () => {
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== owner || (!recoverMissing && this.storage.get(consentKey) !== owner) || !this.canApply()) {
        throw new Error('Synchronization paused because the account or screen changed.')
      }
    }
    const checkpoint = () => {
      check()
      if (!this.storage.set(key, JSON.stringify({ seen: [...seen].slice(-10000), tracks: Object.fromEntries(baseline), retirementReceipts: Object.fromEntries(retirementReceipts), pendingTracks: Object.fromEntries(pending.track), pendingWrites: { track: Object.fromEntries(pending.track), score: Object.fromEntries(pending.score), ghost: Object.fromEntries(pending.ghost) } }))) {
        throw new Error('Could not save sync checkpoint.')
      }
    }
    const listPersonal = cloud.listPersonal.bind(cloud)
    const downloadPersonal = cloud.downloadPersonal.bind(cloud)
    const uploadPersonal = cloud.uploadPersonal.bind(cloud)
    const remoteRetirements: PersonalSyncRetirement[] = []
    const protectedLegacyKeys = new Set<string>()
    const pinned = new Set<string>()
    const listLatest = async (kind: PersonalSyncKind) => {
      const remote: PersonalSyncItem[] = []
      let cursor: string | undefined
      const cursors = new Set<string>()
      do {
        check()
        const page = await listPersonal(kind, cursor, signal)
        check()
        remote.push(...page.items)
        if (kind === 'track') {
          remoteRetirements.push(...page.retirements ?? [])
          for (const row of page.retirements ?? []) pinned.add(row.retirement.canonicalId)
        }
        cursor = page.cursor
        if (cursor && cursors.has(cursor)) throw new Error('Repeated cloud sync cursor.')
        if (cursor) cursors.add(cursor)
      } while (cursor)
      if (kind === 'track') for (const row of remoteRetirements) pinned.delete(row.key)
      // Only the authoritative latest version per key participates in sync.
      const latest = new Map<string, PersonalSyncItem>()
      for (const item of remote) {
        const previous = latest.get(item.key)
        if (!previous || item.createdAt > previous.createdAt || (item.createdAt === previous.createdAt && item.id > previous.id)) latest.set(item.key, item)
      }
      return latest
    }
    const restoreRetiredTracks = async () => {
      if (!remoteRetirements.length) return
      const download = cloud.downloadRetiredTrack?.bind(cloud)
      const downloadReplay = cloud.downloadReceivedReplay?.bind(cloud)
      await recoverCloudInboxRetirements({
        owner, storage: this.storage, tracks: this.tracks, decode: decodePrivateTrack,
        receipts: retirementReceipts, recoverMissing, checkpoint,
        ...(this.receivedGhosts ? { received: this.receivedGhosts } : {}),
        ...(download ? { download: (key: string) => download(key, signal) } : {}),
        ...(downloadReplay ? { downloadReplay: (reference: NonNullable<PersonalSyncRetirement['replay']>) => downloadReplay(reference, signal) } : {}), check,
        restoreGhost: (track, id) => restoreReceivedGhost(this.receivedGhosts, track, id),
        ...(this.consolidateRetiredTracks ? { consolidate: this.consolidateRetiredTracks } : {}),
      }, remoteRetirements)
    }
    const reconcilePending = (kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>): void => {
      // Reconcile the authoritative latest version before considering another write.
      // A historical hash is not proof that the current cloud snapshot matches.
      for (const [itemKey, hash] of pending[kind]) {
        if (latest.get(itemKey)?.hash === hash) {
          if (kind === 'track') baseline.set(itemKey, hash)
          pending[kind].delete(itemKey)
          checkpoint()
        }
      }
    }
    const activeRetirements = async (): Promise<Map<string, InboxTrackRetirement>> => {
      const active = new Map<string, InboxTrackRetirement>()
      for (const [id, retirement] of Object.entries(readAccountInboxRetirements(this.storage, owner))) {
        if (retirement.owner !== owner || this.tracks.find(asTrackId(id))) continue
        if (pinned.has(id) || remoteRetirements.some(row => row.key === retirement.canonicalId)) continue
        const target = this.tracks.find(retirement.canonicalId)
        const layout = target && challengeCourseLayout(target)
        if (layout && await hashCourseLayout(layout) === retirement.layoutHash) active.set(id, retirement)
      }
      return active
    }
    const restoreRetiredSource = async (track: Track, item: PersonalSyncItem): Promise<boolean> => {
      const retired = (await activeRetirements()).get(track.id)
      if (!retired || track.origin !== 'imported' || (track.inboxChallengeOrigin && track.inboxChallengeOrigin.owner !== owner)) return false
      const identity = await verifiedChallengeCourse(track)
      if (!identity || await signedCourseFingerprint(identity) !== retired.fingerprint) return false
      check()
      if (track.inboxChallengeOrigin) await restoreReceivedGhost(this.receivedGhosts, track, retired.canonicalId)
      check()
      baseline.set(item.key, item.hash)
      return true
    }
    const mergeTrack = async (item: PersonalSyncItem, decoded: unknown, conflicted: Set<string>): Promise<boolean> => {
      const track = await decodePrivateTrack(decoded, item.key)
      check()
      if (track.inboxChallengeOrigin && track.inboxChallengeOrigin.owner !== owner) {
        throw new Error('Private challenge belongs to another account.')
      }
      if (track.inboxChallengeOrigin) protectedLegacyKeys.add(item.key)
      const existing = this.tracks.find(track.id)
      if (await restoreRetiredSource(track, item)) return true
      const localContent = existing ? JSON.stringify(existing) : undefined
      const localHash = localContent !== undefined ? await personalHash(localContent) : undefined
      check()
      const decision = await trackMergeDecision(existing, track, {
        localHash, remoteHash: item.hash, baselineHash: baseline.get(item.key),
        recoverMissing: recoverMissing || (pinned.has(item.key) && !!readAccountInboxRetirements(this.storage, owner)[item.key]),
      })
      check()
      if (decision === 'acknowledge') {
        if (existing?.inboxCourse && track.inboxChallengeOrigin) {
          await restoreReceivedGhost(this.receivedGhosts, track, existing.id)
          check()
        }
        baseline.set(item.key, item.hash)
      }
      if (decision === 'conflict') {
        conflicts++
        conflicted.add(item.key)
        return false
      }
      if (decision === 'deleted') {
        seen.add(item.id)
        checkpoint()
        return false
      }
      if (decision === 'restore') {
        // Hash the intended normalized save, never a subsequent local edit
        // that happens to be present when asynchronous storage commits.
        const normalized = decodeTrack(track, Date.now())
        if (!normalized) throw new Error('Invalid cloud track.')
        const restoredHash = await personalHash(JSON.stringify(normalized))
        check()
        const latestLocal = this.tracks.find(track.id)
        if ((latestLocal ? JSON.stringify(latestLocal) : undefined) !== localContent) throw new Error('Local track changed during sync; retry.')
        if (!await this.tracks.save(normalized)) throw new Error('Could not restore cloud track.')
        check()
        baseline.set(item.key, restoredHash)
        downloaded++
      }
      return true
    }
    const inspectionReason = async (kind: PersonalSyncKind, item: PersonalSyncItem): Promise<'pinned' | 'inboxCourse' | 'retirementAlias' | undefined> => {
      if (kind === 'track') {
        if (pinned.has(item.key)) return 'pinned'
        return this.tracks.find(asTrackId(item.key))?.inboxCourse ? 'inboxCourse' : undefined
      }
      const aliases = await activeRetirements()
      if (kind === 'score') return aliases.has(item.key) ? 'retirementAlias' : undefined
      return [...aliases.values()].some(alias => Object.hasOwn(alias.ghostKeys, item.key)) ? 'retirementAlias' : undefined
    }
    const mergeRemote = async (kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>, conflicted: Set<string>, emit: (fraction: number, phase: string) => void, label: string): Promise<void> => {
      const candidates = [...latest.values()]
      let checked = 0
      const fetchItem = async (item: PersonalSyncItem) => {
        check()
        const counts = diagnostics?.kinds[kind]
        if (!seen.has(item.id)) { if (counts) counts.unseen++ }
        else if (recoverMissing) { if (counts) counts.recovery++ }
        else if (pending[kind].has(item.key)) { if (counts) counts.pending++ }
        else {
          const reason = await inspectionReason(kind, item)
          if (!reason) { if (counts) counts.skippedSeen++; return undefined }
          if (counts) counts[reason]++
        }
        check()
        return downloadPersonal(kind, item.id, signal, item.key)
      }
      // Tracks can carry much larger payloads; bound memory and network pressure.
      for await (const { item, value } of settledWindows(candidates, kind === 'track' ? 2 : 4, fetchItem)) {
        emit(.5 * checked++ / candidates.length, 'Checking ' + label + ' · ' + checked + '/' + candidates.length)
        check()
        if (!value) continue
        if (value.key !== item.key || value.hash !== item.hash) throw new Error('Cloud sync item changed.')
        const decoded: unknown = JSON.parse(value.content)
        if (kind === 'track') {
          if (!await mergeTrack(item, decoded, conflicted)) continue
        } else if (kind === 'score') {
          const retired = (await activeRetirements()).get(item.key)
          check()
          if (!await this.scores.mergeCloudScores(retired?.canonicalId ?? asTrackId(item.key), decoded)) throw new Error('Could not merge cloud scores.')
          downloaded++
        } else {
          const retiredKey = [...(await activeRetirements()).values()].map(retirement => retirement.ghostKeys[item.key]).find(key => !!key)
          check()
          if (!this.ghosts.mergeCloudRun(retiredKey ?? item.key, decoded)) throw new Error('Could not restore cloud ghost: device storage may be full.')
          downloaded++
        }
        seen.add(item.id)
        checkpoint()
      }
    }
    const skipUpload = (kind: PersonalSyncKind, key: string, conflicted: ReadonlySet<string>) =>
      conflicted.has(key) || (kind === 'track' && protectedLegacyKeys.has(key))
    const uploadLocal = async (kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>, conflicted: Set<string>, emit: (fraction: number, phase: string) => void, label: string): Promise<void> => {
      const entries = this.localSyncEntries(kind, owner)
      let pushed = 0
      const send = async ([itemKey, initialValue]: [string, unknown]): Promise<UploadOutcome | undefined> => {
        check()
        if (skipUpload(kind, itemKey, conflicted)) return undefined
        // Editable tracks are rechecked at the write boundary and stay serial.
        // Scores and ghosts are immutable snapshots for this pass.
        const value = kind === 'track' ? this.tracks.find(asTrackId(itemKey)) : initialValue
        if (value === undefined) return undefined
        const content = JSON.stringify(value)
        const hash = await personalHash(content)
        check()
        if (kind === 'track' && JSON.stringify(this.tracks.find(asTrackId(itemKey))) !== content) throw new Error('Local track changed during sync; retry.')
        if (latest.get(itemKey)?.hash === hash) {
          if (pending[kind].delete(itemKey)) checkpoint()
          return undefined
        }
        pending[kind].set(itemKey, hash)
        checkpoint()
        try {
          const item = await uploadPersonal(kind, itemKey, content, signal, latest.get(itemKey)?.hash ?? null)
          return { type: 'saved', hash, item }
        } catch (error) {
          check()
          if (!(error instanceof CloudHttpError) || error.status !== 413) throw error
          return { type: 'oversized' }
        }
      }
      for await (const { item: [itemKey], value: outcome } of settledWindows(entries, kind === 'track' ? 1 : 2, send)) {
        emit(.5 + .5 * pushed++ / entries.length, 'Synchronizing ' + label + ' · ' + pushed + '/' + entries.length)
        check()
        if (!outcome) continue
        if (outcome.type === 'oversized') {
          // Confirmed rejection cannot have created a remote version.
          pending[kind].delete(itemKey)
          checkpoint()
          oversized[kind] = (oversized[kind] ?? 0) + 1
          continue
        }
        const { item, hash } = outcome
        if (item.key !== itemKey || item.hash !== hash) throw new Error('Invalid cloud sync acknowledgement.')
        seen.add(item.id)
        if (kind === 'track') baseline.set(itemKey, hash)
        pending[kind].delete(itemKey)
        uploaded++
        checkpoint()
      }
    }
    const kinds: PersonalSyncKind[] = cloud.snapshot()?.personalRecordsAllowed ? ['track', 'score', 'ghost'] : ['track']
    const syncKind = async (kind: PersonalSyncKind, index: number) => {
      const label = kind === 'track' ? 'tracks' : kind === 'score' ? 'records' : 'ghosts'
      const emit = (fraction: number, phase: string) => report?.((index + fraction) / kinds.length, phase)
      check()
      emit(0, `Checking ${label}`)
      const latest = await listLatest(kind)
      reconcilePending(kind, latest)
      // Score and ghost destinations depend on the same remote retirement graph as tracks.
      const remote = await personalHash(JSON.stringify([[...latest.values()].map(({ id, key, hash, createdAt }) => [id, key, hash, createdAt]),
        remoteRetirements]))
      check()
      const local = this.kindRevision(kind, owner)
      const candidate = local === undefined ? undefined : { owner, epoch, local, remote }
      if (incremental && !recoverMissing && candidate && !pending[kind].size && this.matchesKindCheckpoint(kind, candidate)) {
        if (diagnostics) diagnostics.kinds[kind].skippedCheckpoint += latest.size
        emit(1, `Synchronized ${label}`)
        return
      }
      this.kindCheckpoints.delete(kind)
      const conflicted = new Set<string>()
      await mergeRemote(kind, latest, conflicted, emit, label)
      if (kind === 'track') {
        check()
        await restoreRetiredTracks()
        await this.reconcileInboxTracks?.(owner, pinned)
        check()
      }
      if (recoverMissing) return // Explicit recovery never pushes local data.
      await uploadLocal(kind, latest, conflicted, emit, label)
      check()
      if (candidate && !conflicted.size && !pending[kind].size && !oversized[kind]) {
        this.rememberKindCheckpoint(kind, candidate)
      }
      emit(1, `Synchronized ${label}`)
    }
    for (const [index, kind] of kinds.entries()) await syncKind(kind, index)
    const summary = uploaded + ' uploaded, ' + downloaded + ' restored.' +
      (conflicts ? ` ${conflicts} track conflict(s); local and cloud edits retained separately; manual resolution required.` : '')
    if (Object.keys(oversized).length) {
      const failed = (['track', 'score', 'ghost'] as const)
        .filter(kind => oversized[kind])
        .map(kind => `${oversized[kind] ?? 0} ${kind} item(s)`)
        .join(', ')
      throw new Error('Cloud sync partially completed: ' + summary + ' HTTP 413 prevented uploading ' + failed +
        '. Your local data is intact.')
    }
    return `Cloud sync: ${summary}`
  }
}

async function decodePrivateTrack(value: unknown, key: string): Promise<Track> {
  if (!value || typeof value !== 'object') throw new Error('Invalid cloud track.')
  const track = decodeTrack(value, Date.now())
  if (!track || track.id !== key || isSeededTrack(track)) throw new Error('Invalid private track identity.')
  const source = track.signedChallengeSource ?? track.signedSource
  const payload = { ...track }
  delete payload.signedSource
  delete payload.signedChallengeSource
  delete payload.inboxCourse
  delete payload.inboxChallengeOrigin
  delete payload.creatorChallenge
  const content = source ?? JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(payload), track: payload })
  const validated = await parseSharedTrackImport(content)
  if (!validated.ok) throw new Error(validated.message)
  if (source) {
    // Preserve the signed original's geometry and local identity used by records.
    if (track.origin !== 'imported') throw new Error('Invalid signed track provenance.')
    const restored: Track = { ...validated.track, id: track.id, name: track.name, origin: 'imported',
      createdAt: track.createdAt, updatedAt: track.updatedAt,
      ...(track.shortCode ? { shortCode: track.shortCode } : {}),
      ...(track.raceRevision !== undefined ? { raceRevision: track.raceRevision } : {}),
      ...(validated.signedSource ? { signedSource: validated.signedSource } : {}),
      ...(validated.signedChallengeSource ? { signedChallengeSource: validated.signedChallengeSource } : {}),
      ...(track.inboxChallengeOrigin ? { inboxChallengeOrigin: track.inboxChallengeOrigin } : {}) }
    return track.inboxCourse ? canonicalChallengeTrack(restored) : restored
  }
  return track
}

interface TrackMergeHashes {
  readonly localHash: string | undefined
  readonly remoteHash: string
  readonly baselineHash: string | undefined
  readonly recoverMissing: boolean
}

/** Compare acknowledged state separately from I/O and retirement handling. */
async function trackMergeDecision(existing: Track | undefined, remote: Track, hashes: TrackMergeHashes):
  Promise<'acknowledge' | 'keep' | 'conflict' | 'deleted' | 'restore'> {
  const { localHash, remoteHash, baselineHash, recoverMissing } = hashes
  if (localHash === remoteHash) return 'acknowledge'
  if (existing?.inboxCourse && (remote.inboxCourse || remote.inboxChallengeOrigin) && await matchingChallengeCourse(remote, existing)) return 'acknowledge'
  if (existing && !recoverMissing && remoteHash === baselineHash) return 'keep'
  if (existing && (existing.origin === 'imported' || recoverMissing || localHash !== baselineHash)) return 'conflict'
  if (!existing && baselineHash !== undefined && !recoverMissing) return 'deleted'
  return 'restore'
}

/** Acknowledging a legacy source without keeping its replay loses the exact
 * challenge on another device. Persist it before committing the sync checkpoint. */
async function restoreReceivedGhost(store: ReceivedChallengeGhostStore | undefined, track: Track, canonicalId: Track['id']): Promise<void> {
  const origin = track.inboxChallengeOrigin
  const content = track.signedChallengeSource ?? track.signedSource
  if (!store || !origin || !content || !await verifiedChallengeCourse(track)) {
    throw new Error('Could not preserve received challenge during synchronization.')
  }
  await store.put({ owner: origin.owner, trackId: canonicalId, messageId: origin.id, content })
}
