import type { KeyValueStore, TrackStore, ScoreStore } from '@/application/ports/storage'
import type { CloudProgressPort, PersonalSyncItem, PersonalSyncKind, CloudSyncProgress } from './cloudProgress'
import { personalHash } from './cloudProgress'
import { asTrackId, type Track } from '@/domain/model'
import { decodeTrack, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { GhostRun } from '@/application/race/ghostReplay'

interface SyncScoreStore extends Pick<ScoreStore, 'forTrack'> {
  mergeCloudScores(trackId: Track['id'], value: unknown): boolean
}
interface SyncGhostStore {
  cloudRuns(): Readonly<Record<string, GhostRun>>
  mergeCloudRun(key: string, value: unknown): boolean
}

const consentKey = 'trackforge-personal-sync-owner-v1'
interface Manifest { seen: string[]; tracks: Record<string, string>; pendingTracks?: Record<string, string> }

/** Private device sync. Immutable server versions preserve conflicting edits.
 * Explicit initial consent avoids silently uploading this device's library to a new account. */
export class PersonalSync {
  private pending: Promise<string> | undefined
  constructor(private readonly cloud: CloudProgressPort, private readonly storage: KeyValueStore,
    private readonly tracks: TrackStore, private readonly scores: SyncScoreStore,
    private readonly ghosts: SyncGhostStore, private readonly canApply: () => boolean) {}

  disable(): void {
    if (!this.storage.remove(consentKey)) throw new Error('Could not disable device synchronization.')
  }

  enabled(): boolean {
    const account = this.cloud.snapshot()
    return Boolean(account?.trackBackupsAllowed && account.userId === this.storage.get(consentKey))
  }

  sync(explicit = false, recoverMissing = false, signal?: AbortSignal, report?: CloudSyncProgress): Promise<string> {
    if (this.pending) return recoverMissing ? Promise.reject(new Error('Synchronization already in progress; retry recovery when it completes.')) : this.pending
    const owner = this.cloud.snapshot()?.userId
    if (!owner || !this.cloud.snapshot()?.trackBackupsAllowed) return Promise.reject(new Error('Cloud track synchronization is disabled.'))
    if (!explicit && !this.enabled()) return Promise.resolve('')
    if (explicit && !recoverMissing && !this.storage.set(consentKey, owner)) return Promise.reject(new Error('Could not save sync preference.'))
    const pending = this.run(owner, recoverMissing, signal, report)
    this.pending = pending
    void pending.then(() => { if (this.pending === pending) this.pending = undefined },
      () => { if (this.pending === pending) this.pending = undefined })
    return pending
  }

  private async run(owner: string, recoverMissing: boolean, signal?: AbortSignal, report?: CloudSyncProgress): Promise<string> {
    const cloud = this.cloud
    if (!cloud.listPersonal || !cloud.uploadPersonal || !cloud.downloadPersonal) throw new Error('Private sync unavailable.')
    const key = 'trackforge-personal-sync-manifest-v1:' + owner
    const manifest: Manifest = JSON.parse(this.storage.get(key) ?? '{"seen":[],"tracks":{}}')
    if (!Array.isArray(manifest.seen) || !manifest.tracks || typeof manifest.tracks !== 'object') throw new Error('Invalid sync checkpoint; local data kept.')
    const seen = new Set(manifest.seen)
    const baseline = new Map(Object.entries(manifest.tracks))
    const pendingTracks = new Map(Object.entries(manifest.pendingTracks ?? {}))
    const epoch = cloud.accountEpoch?.()
    let uploaded = 0, downloaded = 0, conflicts = 0
    const check = () => {
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== owner || (!recoverMissing && this.storage.get(consentKey) !== owner) || !this.canApply()) {
        throw new Error('Synchronization paused because the account or screen changed.')
      }
    }
    const checkpoint = () => {
      check()
      if (!this.storage.set(key, JSON.stringify({ seen: [...seen].slice(-10000), tracks: Object.fromEntries(baseline), pendingTracks: Object.fromEntries(pendingTracks) }))) {
        throw new Error('Could not save sync checkpoint.')
      }
    }
    const kinds: PersonalSyncKind[] = cloud.snapshot()?.personalRecordsAllowed ? ['track', 'score', 'ghost'] : ['track']
    for (const [index, kind] of kinds.entries()) {
      const label = kind === 'track' ? 'tracks' : kind === 'score' ? 'records' : 'ghosts'
      const emit = (fraction: number, phase: string) => report?.((index + fraction) / kinds.length, phase)
      check()
      emit(0, 'Checking ' + label)
      const remote: PersonalSyncItem[] = []
      let cursor: string | undefined
      let compactionEnabled = false
      const versions = new Map<string, number>()
      const cursors = new Set<string>()
      do {
        check()
        const page = await cloud.listPersonal(kind, cursor, signal)
        check()
        remote.push(...page.items)
        compactionEnabled ||= page.compactionEnabled === true
        for (const item of page.items) versions.set(item.key, (versions.get(item.key) ?? 0) + 1)
        cursor = page.cursor
        if (cursor && cursors.has(cursor)) throw new Error('Repeated cloud sync cursor.')
        if (cursor) cursors.add(cursor)
      } while (cursor)
      // Only the most recently stored track version is considered for automatic restore.
      const latest = new Map<string, PersonalSyncItem>()
      for (const item of remote) {
        const previous = latest.get(item.key)
        if (!previous || item.createdAt > previous.createdAt || (item.createdAt === previous.createdAt && item.id > previous.id)) latest.set(item.key, item)
      }
      const known = new Set(remote.map(item => JSON.stringify([item.key, item.hash])))
      // Recover writes which committed but lost their HTTP acknowledgement.
      if (kind === 'track') for (const [trackKey, hash] of pendingTracks) {
        if (known.has(JSON.stringify([trackKey, hash]))) {
          baseline.set(trackKey, hash)
          pendingTracks.delete(trackKey)
          checkpoint()
        }
      }
      const conflicted = new Set<string>()
      const candidates = kind === 'track' ? [...latest.values()] : remote
      let checked = 0
      for (const item of candidates) {
        emit(.5 * checked++ / candidates.length, 'Checking ' + label + ' · ' + checked + '/' + candidates.length)
        check()
        if (seen.has(item.id) && !recoverMissing) continue
        const value = await cloud.downloadPersonal(kind, item.id, signal)
        check()
        if (value.key !== item.key || value.hash !== item.hash) throw new Error('Cloud sync item changed.')
        const decoded: unknown = JSON.parse(value.content)
        if (kind === 'track') {
          const track = await decodePrivateTrack(decoded, item.key)
          check()
          const existing = this.tracks.find(track.id)
          const localContent = existing ? JSON.stringify(existing) : undefined
          const localHash = localContent !== undefined ? await personalHash(localContent) : undefined
          check()
          if (localHash === item.hash) baseline.set(item.key, item.hash)
          else if (existing && !recoverMissing && item.hash === baseline.get(item.key)) {
            // Cloud still contains our last acknowledged version. Local-only edits may be pushed below.
          } else if (existing && (existing.origin === 'imported' || recoverMissing || localHash !== baseline.get(item.key))) {
            conflicts++
            conflicted.add(item.key)
            continue
          } else if (!existing && baseline.has(item.key) && !recoverMissing) {
            // A local deletion is not silently reversed on this device.
            seen.add(item.id)
            checkpoint()
            continue
          } else {
            const latestLocal = this.tracks.find(track.id)
            if ((latestLocal ? JSON.stringify(latestLocal) : undefined) !== localContent) throw new Error('Local track changed during sync; retry.')
            if (!await this.tracks.save(track)) throw new Error('Could not restore cloud track.')
            check()
            baseline.set(item.key, await personalHash(JSON.stringify(this.tracks.find(track.id) ?? track)))
            downloaded++
          }
        } else if (kind === 'score') {
          if (!await this.scores.mergeCloudScores(asTrackId(item.key), decoded)) throw new Error('Could not merge cloud scores.')
          downloaded++
        } else {
          if (!this.ghosts.mergeCloudRun(item.key, decoded)) throw new Error('Could not restore cloud ghost: device storage may be full.')
          downloaded++
        }
        seen.add(item.id)
        checkpoint()
      }
      if (recoverMissing) continue // Explicit recovery never pushes local data.
      const allTracks = this.tracks.list()
      const entries: [string, unknown][] = kind === 'track'
        ? allTracks.filter(track => !isSeededTrack(track)).map(track => [track.id, track])
        : kind === 'score'
          ? [...new Set([...allTracks.map(track => track.id), ...OFFICIAL_COURSES.map(({ track }) => track.id)])]
            .map(id => [id, this.scores.forTrack(id)] as [string, unknown]).filter(([, value]) => Array.isArray(value) && value.length > 0)
          : Object.entries(this.ghosts.cloudRuns())
      let pushed = 0
      for (const [itemKey, value] of entries) {
        emit(.5 + .5 * pushed++ / entries.length, 'Synchronizing ' + label + ' · ' + pushed + '/' + entries.length)
        check()
        if (conflicted.has(itemKey)) continue
        const content = JSON.stringify(value)
        const hash = await personalHash(content)
        check()
        if (known.has(JSON.stringify([itemKey, hash]))) continue
        if (kind === 'track') { pendingTracks.set(itemKey, hash); checkpoint() }
        const item = await cloud.uploadPersonal(kind, itemKey, content, signal)
        check()
        if (item.key !== itemKey || item.hash !== hash) throw new Error('Invalid cloud sync acknowledgement.')
        seen.add(item.id)
        if (kind === 'track') { baseline.set(itemKey, hash); pendingTracks.delete(itemKey) }
        uploaded++
        versions.set(itemKey, (versions.get(itemKey) ?? 0) + 1)
        checkpoint()
      }
      // Only compact after a completed pull/push; explicit recovery remains
      // read-only. Bound maintenance work so a large library cannot monopolize sync.
      if (kind !== 'track' && compactionEnabled && cloud.compactPersonal) {
        const targets = [...versions].filter(([, count]) => count > 1)
          .sort((a, b) => b[1] - a[1]).slice(0, 5)
        for (const [itemKey] of targets) {
          check()
          emit(.99, 'Consolidating ' + label)
          await cloud.compactPersonal(kind, itemKey, signal)
          check()
        }
      }
      check()
      emit(1, 'Synchronized ' + label)
    }
    return 'Cloud sync: ' + uploaded + ' uploaded, ' + downloaded + ' restored.' +
      (conflicts ? ' ' + conflicts + ' track conflict(s); local and cloud edits retained separately; manual resolution required.' : '')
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
  delete payload.creatorChallenge
  const content = source ?? JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(payload), track: payload })
  const validated = await parseSharedTrackImport(content)
  if (!validated.ok) throw new Error(validated.message)
  if (source) {
    // Preserve the signed original's geometry and local identity used by records.
    if (track.origin !== 'imported') throw new Error('Invalid signed track provenance.')
    return { ...validated.track, id: track.id, name: track.name, origin: 'imported',
      createdAt: track.createdAt, updatedAt: track.updatedAt,
      ...(track.raceRevision !== undefined ? { raceRevision: track.raceRevision } : {}),
      ...(validated.signedSource ? { signedSource: validated.signedSource } : {}),
      ...(validated.signedChallengeSource ? { signedChallengeSource: validated.signedChallengeSource } : {}) }
  }
  return track
}
