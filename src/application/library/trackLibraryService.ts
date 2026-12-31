import { sameInboxChallengeOrigin } from '@/domain/progression/inboxChallengeOrigin'
import {
  mapPersistence,
  type Persistence,
  type ScoreStore,
  type TrackStore,
} from '@/application/ports/storage'
import {
  normalizeTrackName,
  type TrackNameResult,
} from '@/application/library/trackName'
import type { RouteKind, Track, TrackId } from '@/domain/model'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'
import { isSeededTrack, type TrackCreator } from '@/domain/track/trackCreator'
import { allocateUniqueTrackName } from '@/application/library/uniqueTrackName'
import { DEFAULT_TRACK_ENVIRONMENT_ID } from '@/domain/track/trackEnvironment'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { normalizeTrackTagSelection, MAX_TRACK_TAGS } from '@/domain/track/trackDiscovery'

export type TrackMutationResult =
  | { readonly ok: true; readonly track: Track }
  | { readonly ok: false; readonly message: string }

export interface TrackLibraryDependencies {
  readonly trackStore: TrackStore
  readonly driftProofs?: import('../ports/driftPublicationProofStore').DriftPublicationProofStore | undefined
  readonly driftOwner?: () => string | undefined
  readonly scoreStore: ScoreStore
  readonly createId: () => TrackId
  readonly now: () => number
}

export class TrackLibraryService {
  constructor(private readonly dependencies: TrackLibraryDependencies) {}

  list(): readonly Track[] {
    return [...this.dependencies.trackStore.list()].sort(
      (left, right) => right.updatedAt - left.updatedAt,
    )
  }

  select(id: TrackId): Track | undefined {
    return this.dependencies.trackStore.find(id)
  }

  create(value: string, creator?: TrackCreator): Persistence<TrackMutationResult> {
    const validated = this.validateName(value)
    if (!validated.ok) return validated
    return this.persist(this.emptyTrack(validated.name, creator), 'Track could not be saved.')
  }

  /** New editor drafts stay in memory until the first deliberate save. */
  createDraft(creator?: TrackCreator, routeKind?: RouteKind): TrackMutationResult {
    const track = this.emptyTrack('Untitled track', creator)
    if (this.dependencies.trackStore.find(track.id)) return { ok: false, message: 'Track could not be created.' }
    return { ok: true, track: routeKind ? { ...track, routeKind } : track }
  }

  private emptyTrack(name: string, creator?: TrackCreator): Track {
    const now = this.dependencies.now()
    return {
      id: this.dependencies.createId(),
      name,
      ...(creator ? { creator } : {}),
      version: 8,
      points: [],
      autoCheckpoints: true,
      trees: [],
      terrain: EMPTY_TERRAIN,
      start: { ratio: 0, reversed: false },
      lighting: 'day',
      environmentId: DEFAULT_TRACK_ENVIRONMENT_ID,
      scenery: [],
      raceRevision: now,
      createdAt: now,
      updatedAt: now,
    }
  }

  /** Reuse only the exact verified publication payload; new revisions keep independent records. */
  findMarketplaceCopy(source: Track, shortCode?: string): Track | undefined {
    if (!source.signedSource) return undefined
    return this.dependencies.trackStore.list().find(track => isSharedTrack(track) &&
      track.shortCode === shortCode && track.signedSource === source.signedSource &&
      track.signedChallengeSource === source.signedChallengeSource &&
      sameInboxChallengeOrigin(track.inboxChallengeOrigin, source.inboxChallengeOrigin))
  }

  importShared(source: Track, trustedShortCode?: string, canonicalId?: TrackId): Persistence<TrackMutationResult> {
    // The read-only original gets a separate library entry and race records.
    const now = this.dependencies.now()
    const name = allocateUniqueTrackName(
      source.name,
      this.dependencies.trackStore.list().map(track => track.name),
    )
    const id = canonicalId ?? this.dependencies.createId()
    if (canonicalId && !source.inboxCourse) return { ok: false, message: 'Canonical identity requires an inbox course.' }
    if (this.dependencies.trackStore.find(id)) return { ok: false, message: 'Shared track could not be saved.' }
    const { shortCode: untrustedShortCode, ...course } = source
    void untrustedShortCode
    const track: Track = {
      ...course, ...(trustedShortCode ? { shortCode: trustedShortCode } : {}), id, name, origin: 'imported',
      createdAt: now, updatedAt: now, raceRevision: canonicalId ? 0 : now,
    }
    return this.persist(track, 'Shared track could not be saved.')
  }

  /** Save a draft as a new track without changing its original or its records. */
  saveAs(source: Track, value: string, creator?: TrackCreator): Persistence<TrackMutationResult> {
    const validated = this.validateName(value)
    if (!validated.ok) return validated
    const id = this.dependencies.createId()
    if (id === source.id || this.dependencies.trackStore.find(id)) {
      return { ok: false, message: 'Track copy could not be saved.' }
    }
    const { creator: sourceCreator, signedSource, signedChallengeSource, creatorChallenge, shortCode, inboxChallengeOrigin, inboxCourse, ...course } = source
    void signedSource
    void signedChallengeSource
    void inboxCourse
    void inboxChallengeOrigin
    void creatorChallenge
    void shortCode
    const copyCreator = creator ?? (isSharedTrack(source) ? undefined : sourceCreator)
    const now = this.dependencies.now()
    const copy: Track = {
      ...course,
      id,
      name: validated.name,
      origin: 'local',
      ...(copyCreator ? { creator: copyCreator } : {}),
      createdAt: now,
      updatedAt: now,
      raceRevision: now,
    }
    return this.persist(copy, 'Track copy could not be saved.')
  }

  /** Update only tracks with this installation's stable creator ID. */
  recredit(creator: TrackCreator): Persistence<{ readonly ok: boolean; readonly count: number }> {
    const updated = this.dependencies.trackStore.list()
      .filter((track) => !isSharedTrack(track) && !isSeededTrack(track) && track.creator?.id === creator.id)
      .filter((track) => track.creator?.name !== creator.name || !track.creator)
      .map((track) => ({ ...track, creator }))
    if (updated.length === 0) return { ok: true, count: 0 }
    const store = this.dependencies.trackStore
    let saved: Persistence<boolean> = true
    if (store.saveMany) saved = store.saveMany(updated)
    else for (const track of updated) {
      saved = mapPersistence(saved, ok => ok ? store.save(track) : false)
    }
    return mapPersistence(saved, ok => ({ ok, count: ok ? updated.length : 0 }))
  }

  /** Fork built-in geometry to a new personal, shareable track before editing. */
  forkSeededForEdit(source: Track, creator?: TrackCreator): Persistence<TrackMutationResult> {
    if (!isSeededTrack(source)) return { ok: false, message: 'Not a built-in track.' }
    const now = this.dependencies.now()
    const name = allocateUniqueTrackName(
      source.name,
      this.dependencies.trackStore.list().map(track => track.name),
    )
    // Omit the seeded creator instead of accidentally inheriting system credit.
    const { creator: systemCreator, shortCode: untrustedShortCode, ...sourceWithoutCreator } = source
    void systemCreator
    void untrustedShortCode
    const copy: Track = {
      ...sourceWithoutCreator,
      id: this.dependencies.createId(),
      name,
      origin: 'local',
      ...(creator ? { creator } : {}),
      createdAt: now,
      updatedAt: now,
      raceRevision: now,
    }
    return this.persist(copy, 'Could not copy the built-in track.')
  }

  /** Validate a rename without persisting an editor draft. */
  renameDraft(source: Track, value: string): TrackMutationResult {
    if (isSharedTrack(source)) return { ok: false, message: SHARED_TRACK_READ_ONLY_MESSAGE }
    const validated = this.validateName(value, source.id)
    return validated.ok
      ? { ok: true, track: { ...source, name: validated.name } }
      : validated
  }

  rename(id: TrackId, value: string): Persistence<TrackMutationResult> {
    const existing = this.dependencies.trackStore.find(id)
    if (!existing) {
      return { ok: false, message: 'Track unavailable.' }
    }
    if (this.dependencies.trackStore.isLegacyDrift?.(id)) return { ok: false, message: 'Save this Drift track in the editor before renaming it.' }
    if (isSharedTrack(existing)) return { ok: false, message: SHARED_TRACK_READ_ONLY_MESSAGE }
    const validated = this.validateName(value, id)
    if (!validated.ok) return validated
    if (validated.name === existing.name) {
      return { ok: true, track: existing }
    }
    const track = {
      ...existing,
      name: validated.name,
      raceRevision: existing.raceRevision ?? existing.updatedAt,
      updatedAt: this.dependencies.now(),
    }
    return this.persist(track, 'Track could not be saved.')
  }

  setTags(id: TrackId, values: unknown): Persistence<TrackMutationResult> {
    const existing = this.dependencies.trackStore.find(id)
    if (!existing) return { ok: false, message: 'Track unavailable.' }
    if (this.dependencies.trackStore.isLegacyDrift?.(id)) return { ok: false, message: 'Save this Drift track in the editor before editing its tags.' }
    if (isSharedTrack(existing) || isSeededTrack(existing)) return { ok: false, message: 'This track’s tags are read-only.' }
    const tags = normalizeTrackTagSelection(values)
    if (!tags) {
      return { ok: false, message: `Choose up to ${MAX_TRACK_TAGS} supported tags.` }
    }
    const track: Track = { ...existing, tags, raceRevision: existing.raceRevision ?? existing.updatedAt, updatedAt: this.dependencies.now() }
    return this.persist(track, 'Track tags could not be saved.')
  }

  delete(id: TrackId): Persistence<boolean> {
    const drift = this.dependencies.trackStore.find(id)?.drift
    const owner = drift && this.dependencies.driftOwner?.()
    return mapPersistence(this.dependencies.trackStore.remove(id), ok => {
      if (!ok) return false
      if (!drift) this.dependencies.scoreStore.removeTrack(id)
      if (owner) this.removeProof(owner, id)
      return true
    })
  }

  private removeProof(owner: string, id: TrackId) {
    try {
      this.dependencies.driftProofs?.remove(owner, id)
    } catch (error) {
      console.warn('Could not clear the deleted track’s Drift finish.', error)
    }
  }

  private persist(track: Track, message: string): Persistence<TrackMutationResult> {
    return mapPersistence<boolean, TrackMutationResult>(this.dependencies.trackStore.save(track), ok =>
      ok ? { ok: true, track } : { ok: false, message })
  }

  private validateName(
    value: string,
    currentId?: TrackId,
  ): TrackNameResult {
    const normalized = normalizeTrackName(value)
    if (!normalized.ok) return normalized
    const duplicate = this.dependencies.trackStore
      .list()
      .some(
        (track) =>
          track.id !== currentId &&
          track.name.toLowerCase() === normalized.name.toLowerCase(),
      )
    return duplicate
      ? {
          ok: false,
          message: 'That track name is already in use.',
        }
      : normalized
  }
}
