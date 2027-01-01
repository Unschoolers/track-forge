import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { PersonalSyncItem, PersonalSyncDiagnostics } from './cloudProgressWire'
import { personalHash } from './cloudProgressWire'
import type { createActiveRetirements } from './activeRetirements'
import type { Track } from '@/domain/model'
import { trackFileContent } from '@/domain/track/trackFile'
import { decodeTrack } from '@/domain/track/trackCodec'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { readAccountInboxRetirements } from '@/application/library/inboxTrackRetirements'
import { matchingChallengeCourse, signedCourseFingerprint, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { parseSharedTrackImport } from '@/application/library/trackImport'

export interface TrackMergeContext {
  readonly owner: string
  readonly storage: KeyValueStore
  readonly tracks: TrackStore
  readonly receivedGhosts: ReceivedChallengeGhostStore | undefined
  readonly recoverMissing: boolean
  readonly baseline: Map<string, string>
  readonly pinned: ReadonlySet<string>
  readonly protectedLegacyKeys: Set<string>
  readonly activeRetirements: ReturnType<typeof createActiveRetirements>
  readonly diagnostics: PersonalSyncDiagnostics
  readonly check: () => void
}

type TrackMergeOutcome = 'restored' | 'conflict' | 'unchanged'

async function restoreRetiredSource(context: TrackMergeContext, track: Track, item: PersonalSyncItem): Promise<boolean> {
  const { owner, activeRetirements, receivedGhosts, baseline, check } = context
  const retired = (await activeRetirements()).get(track.id)
  if (!retired || track.origin !== 'imported' || (track.inboxChallengeOrigin && track.inboxChallengeOrigin.owner !== owner)) return false
  const identity = await verifiedChallengeCourse(track)
  if (!identity || await signedCourseFingerprint(identity) !== retired.fingerprint) return false
  check()
  if (track.inboxChallengeOrigin) await restoreReceivedGhost(receivedGhosts, track, retired.canonicalId)
  check()
  baseline.set(item.key, item.hash)
  return true
}

async function saveRestoredTrack({ tracks, owner, recoverMissing, check }: TrackMergeContext, track: Track): Promise<boolean> {
  if (await tracks.save(track)) return true
  if (!track.drift || tracks.failureReason?.() !== 'drift_track_deleted') throw new Error('Could not restore cloud track.')
  if (!recoverMissing) return false
  check()
  if (!await tracks.restoreDeletedDrift?.(track, owner)) throw new Error('Could not restore cloud track.')
  return true
}

async function restoreTrack(context: TrackMergeContext, track: Track, item: PersonalSyncItem, localContent: string | undefined): Promise<TrackMergeOutcome> {
  const { tracks, baseline, check, diagnostics } = context
  // Hash the intended normalized save, never a subsequent local edit.
  const normalized = decodeTrack(track, Date.now())
  if (!normalized) throw new Error('Invalid cloud track.')
  const restoredHash = await personalHash(JSON.stringify(encodeStoredCourse(normalized)))
  check()
  const latestLocal = tracks.find(track.id)
  if ((latestLocal ? JSON.stringify(encodeStoredCourse(latestLocal)) : undefined) !== localContent) throw new Error('Local track changed during sync; retry.')
  const saved = await saveRestoredTrack(context, normalized)
  check()
  if (!saved) {
    diagnostics.kinds.track.trackNotRestored++
    return 'unchanged'
  }
  baseline.set(item.key, restoredHash)
  diagnostics.kinds.track.restored++
  return 'restored'
}

function incompatibleLocalTrack(tracks: TrackStore, incoming: Track, existing: Track | undefined): boolean {
  return Boolean(existing && (Boolean(existing.drift) !== Boolean(incoming.drift) || tracks.isLegacyDrift?.(incoming.id)))
}

export async function mergePrivateTrack(context: TrackMergeContext, item: PersonalSyncItem, decoded: unknown): Promise<TrackMergeOutcome> {
  const { owner, tracks, baseline, protectedLegacyKeys, check, diagnostics } = context
  const stats = diagnostics.kinds.track
  const track = await decodePrivateTrack(decoded, item.key)
  check()
  if (track.inboxChallengeOrigin && track.inboxChallengeOrigin.owner !== owner) throw new Error('Private challenge belongs to another account.')
  if (track.inboxChallengeOrigin) protectedLegacyKeys.add(item.key)
  const existing = tracks.find(track.id)
  if (await restoreRetiredSource(context, track, item)) {
    stats.trackNotRestored++
    return 'unchanged'
  }
  const localContent = existing ? JSON.stringify(encodeStoredCourse(existing)) : undefined
  const localHash = localContent !== undefined ? await personalHash(localContent) : undefined
  check()
  const decision = incompatibleLocalTrack(tracks, track, existing) ? 'conflict' : await trackMergeDecision(existing, track, {
    localHash, remoteHash: item.hash, baselineHash: baseline.get(item.key),
    recoverMissing: recoverTrackRequested(context, item.key),
  })
  check()
  if (decision === 'conflict') {
    stats.conflicts++
    return 'conflict'
  }
  if (decision === 'restore') return restoreTrack(context, track, item, localContent)
  if (decision === 'acknowledge') await acknowledgeTrack(context, track, item, existing)
  // A deleted or kept track is not restored; the caller records context and checkpoints.
  stats.trackNotRestored++
  return 'unchanged'
}

function recoverTrackRequested({ recoverMissing, pinned, storage, owner }: TrackMergeContext, key: string): boolean {
  return recoverMissing || (pinned.has(key) && Boolean(readAccountInboxRetirements(storage, owner)[key]))
}

async function acknowledgeTrack(context: TrackMergeContext, track: Track, item: PersonalSyncItem, existing?: Track): Promise<void> {
  if (existing?.inboxCourse && track.inboxChallengeOrigin) {
    await restoreReceivedGhost(context.receivedGhosts, track, existing.id)
    context.check()
  }
  context.baseline.set(item.key, item.hash)
}

async function decodePrivateTrack(value: unknown, key: string): Promise<Track> {
  if (!value || typeof value !== 'object') throw new Error('Invalid cloud track.')
  const track = decodeTrack(value, Date.now())
  if (!track || track.id !== key || isSeededTrack(track)) throw new Error('Invalid private track identity.')
  const source = track.signedChallengeSource ?? track.signedSource
  // Private editable layouts can be incomplete. Signed imports still require the original export validation.
  if (track.drift && !source) return track
  const content = source ?? trackFileContent(track)
  const validated = await parseSharedTrackImport(content)
  if (!validated.ok) throw new Error(validated.message)
  if (source) return restoreSignedTrack(track, validated)
  return track
}

function restoreSignedTrack(track: Track, validated: Extract<Awaited<ReturnType<typeof parseSharedTrackImport>>, { ok: true }>): Track {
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
