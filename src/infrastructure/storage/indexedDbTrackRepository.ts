import type { TrackStore } from '@/application/ports/storage'
import type { Track, TrackId } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import {
  driftReceipt, IndexedDbDriftRows, isDriftReceipt, type LegacyDriftSource,
  privateTrackKey, type PrivateTrackKey, type TrackRowKey,
} from './indexedDbDriftRows'
import { BrowserTrackRepository } from './trackRepository'
import { STORAGE_KEYS } from './storageKeys'
import { TrackRecoveryRequiredError, type UndecodableTrack } from './trackLibraryRecovery'

const DATABASE = 'trackforge-track-library'
// An older client would otherwise include unreadable private rows in its global diagnostic export.
const DATABASE_VERSION = 2
const TRACKS = 'tracks'
const BACKUP = 'legacyBackup'
const LEGACY_KEYS = [STORAGE_KEYS.tracks, STORAGE_KEYS.legacyTracks, STORAGE_KEYS.trackMigration, ...STORAGE_KEYS.legacyAutosaves]

type LegacyRecord = { key: string; value: string }
type HydratedTracks = { tracks: Track[]; invalid: UndecodableTrack[] }
type TrackRowChange = {
  readonly key: TrackRowKey
  readonly baseline: Track | undefined
  readonly next: Track | undefined
  readonly source?: LegacyDriftSource
  readonly requireDriftReceipt?: boolean
}

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
    ? error.name : 'storage_error'
}

function rowContent(value: unknown, key: TrackRowKey): unknown {
  if (!Array.isArray(key)) return value
  return value && typeof value === 'object' && 'course' in value ? value.course : undefined
}

function decodePrivateRow(raw: unknown, key: PrivateTrackKey, decodeAt: number): Track | undefined {
  const track = decodeTrack(rowContent(raw, key), decodeAt)
  return track?.drift && track.id === key[1] ? track : undefined
}

function sameTrack(left: unknown, right: Track | undefined, decodeAt: number, key?: TrackRowKey): boolean {
  if (right === undefined) return left === undefined
  const decoded = Array.isArray(key) ? decodePrivateRow(left, key, decodeAt) : decodeTrack(left, decodeAt)
  return decoded !== undefined && JSON.stringify(decoded) === JSON.stringify(right)
}

function putStoredCourses(store: IDBObjectStore, tracks: readonly Track[]): void {
  for (const track of tracks) store.put(encodeStoredCourse(track))
}

/** Preserve the native request result type and reject with the original storage error. */
function readRequest<T>(request: IDBRequest<T>, failure: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error(failure))
  })
}

async function readTrackRows(db: IDBDatabase) {
  const transaction = db.transaction([TRACKS, BACKUP], 'readonly')
  const store = transaction.objectStore(TRACKS)
  // Hydrate track rows and legacy receipts from the same committed snapshot.
  const values = readRequest<unknown[]>(store.getAll(), 'Could not read track storage.')
  const keys = readRequest(store.getAllKeys(), 'Could not read track keys.')
  const receipts = readRequest(transaction.objectStore(BACKUP).getAllKeys(), 'Could not read legacy track receipts.')
  const [valueRows, keyRows, legacyKeys] = await Promise.all([values, keys, receipts])
  if (keyRows.length !== valueRows.length) throw new Error('Track records and keys could not be read consistently.')
  return { values: valueRows, keys: keyRows, receipts: new Set(legacyKeys.filter(isDriftReceipt)) }
}

function hydrateRow(result: HydratedTracks, drift: IndexedDbDriftRows, row: UndecodableTrack, decodeAt: number): void {
  const { key, value } = row
  if (Array.isArray(key)) {
    if (privateTrackKey(key)) {
      const track = decodePrivateRow(value, key, decodeAt)
      if (track) drift.save(key, track)
      else drift.markDamaged(key)
    }
    return
  }
  // A misplaced private payload must never reach the signed-out recovery export.
  if (value && typeof value === 'object' && ('drift' in value || 'course' in value)) return
  const track = decodeTrack(value, decodeAt)
  if (track) result.tracks.push(track)
  else result.invalid.push(row)
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new DOMException('Track transaction aborted.', 'AbortError'))
  })
}

function openDatabase(factory: IDBFactory, legacy: Storage): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, DATABASE_VERSION)
    let blocked = false
    let migrationError: unknown
    request.onupgradeneeded = (event) => {
      // Version 2 changes the supported row format. It never promotes legacy Drift courses.
      if (event.oldVersion !== 0) return
      try {
        const db = request.result
        const trackStore = db.createObjectStore(TRACKS, { keyPath: 'id' })
        const backup = db.createObjectStore(BACKUP, { keyPath: 'key' })
        const snapshot = new Map<string, string | null>(LEGACY_KEYS.map(key => [key, legacy.getItem(key)]))
        const source = new BrowserTrackRepository({
          get: key => snapshot.get(key) ?? null,
          set: () => false,
          remove: () => false,
        })
        // Schema, normalized tracks and exact source are committed together.
        putStoredCourses(trackStore, source.readForMigration())
        for (const [key, value] of snapshot) if (value !== null) backup.put({ key, value })
      } catch (error) {
        migrationError = error
        request.transaction?.abort()
      }
    }
    request.onblocked = () => {
      blocked = true
      reject(new Error('Track storage is blocked by another open game window.'))
    }
    request.onerror = () => reject(migrationError ?? request.error ?? new Error('Could not open track storage.'))
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

async function cleanupMigratedStorage(db: IDBDatabase, legacy: Storage): Promise<void> {
  const backup = db.transaction(BACKUP, 'readonly').objectStore(BACKUP)
  const rows = await Promise.all(LEGACY_KEYS.map(key =>
    readRequest<LegacyRecord | undefined>(backup.get(key), 'Could not read legacy track backup.')))
  for (const { key, value } of rows.filter(row => row !== undefined)) {
    try {
      if (legacy.getItem(key) === value) legacy.removeItem(key)
    } catch (error) {
      console.error('Could not clean up migrated track storage.', errorName(error))
    }
  }
}

function archiveLegacySource(backup: IDBObjectStore, source: LegacyDriftSource): void {
  const original = backup.get(source.key)
  original.onsuccess = () => {
    if (original.result === undefined) backup.add(source)
  }
}

function persistRow(store: IDBObjectStore, { key, next }: TrackRowChange): void {
  if (next) {
    const course = encodeStoredCourse(next)
    store.put(Array.isArray(key) ? { id: key, course } : course)
  } else store.delete(key)
}

function persistChanges(store: IDBObjectStore, changes: readonly TrackRowChange[]): void {
  const archived = new Set<string>()
  for (const change of changes) {
    persistRow(store, change)
    const { key, source } = change
    if (!source || !Array.isArray(key)) continue
    const backup = store.transaction.objectStore(BACKUP)
    backup.add({ key: driftReceipt(key), value: '1' })
    if (archived.has(source.key)) continue
    archived.add(source.key)
    archiveLegacySource(backup, source)
  }
}

/** Hydrated reads stay synchronous; writes publish to the cache only on commit. */
export class IndexedDbTrackRepository implements TrackStore {
  private failure: string | null = null
  private revision = 0

  syncRevision(): number { return this.revision }
  private readonly tracks = new Map<TrackId, Track>()
  private readonly protectedKeys: ReadonlySet<string>
  private driftOwner: () => string | undefined = () => undefined

  private constructor(
    private readonly db: IDBDatabase,
    private readonly decodeAt: number,
    private readonly drift: IndexedDbDriftRows,
    { tracks, invalid }: HydratedTracks,
  ) {
    this.protectedKeys = new Set(invalid.flatMap(({ key }) => typeof key === 'string' ? [key] : []))
    this.recoveryMode = invalid.length > 0
    for (const track of tracks) this.tracks.set(track.id, track)
    db.onversionchange = () => db.close()
  }

  private readonly recoveryMode: boolean

  static async open(legacy: Storage = window.localStorage, factory: IDBFactory = indexedDB, recoverUndecodable = false): Promise<IndexedDbTrackRepository> {
    const db = await openDatabase(factory, legacy)
    try {
      const { values, keys, receipts } = await readTrackRows(db)
      const decodeAt = Date.now()
      const drift = new IndexedDbDriftRows(legacy, receipts)
      const hydrated: HydratedTracks = { tracks: [], invalid: [] }
      for (const [index, key] of keys.entries()) hydrateRow(hydrated, drift, { key, value: values[index] }, decodeAt)
      if (hydrated.invalid.length && !recoverUndecodable) throw new TrackRecoveryRequiredError(hydrated.invalid)
      const repository = new IndexedDbTrackRepository(db, decodeAt, drift, hydrated)
      // Free the old quota only after reading the committed database. Keep an
      // exact backup. Never remove a source that changed since migration.
      if (!repository.recoveryMode) await cleanupMigratedStorage(db, legacy)
      return repository
    } catch (error) {
      db.close()
      throw error
    }
  }

  setDriftOwner(owner: () => string | undefined): void {
    this.driftOwner = owner
  }

  driftProblem(): string | undefined {
    const owner = this.driftOwner()
    return owner === undefined ? undefined : this.drift.problem(owner)
  }

  isLegacyDrift(id: TrackId): boolean {
    const owner = this.driftOwner()
    if (owner === undefined || this.tracks.has(id)) return false
    const key: PrivateTrackKey = [owner, id]
    return !this.drift.stored(key) && this.drift.find(key) !== undefined
  }

  list(): readonly Track[] {
    const owner = this.driftOwner()
    const scoped = owner === undefined ? [] : this.drift.list(owner).filter(({ id }) => !this.tracks.has(id))
    return [...this.tracks.values(), ...scoped].map(track => structuredClone(track))
  }

  find(id: TrackId): Track | undefined {
    const owner = this.driftOwner()
    const track = this.tracks.get(id) ?? (owner === undefined ? undefined : this.drift.find([owner, id]))
    return track ? structuredClone(track) : undefined
  }

  failureReason(): string | null { return this.failure }

  isInRecoveryMode(): boolean { return this.recoveryMode }

  save(track: Track): Promise<boolean> { return this.saveMany([track]) }

  async restoreDeletedDrift(track: Track, owner: string): Promise<boolean> {
    const normalized = decodeTrack(track, Date.now())
    if (!normalized?.drift || normalized.origin === 'seeded') {
      this.failure = 'invalid_track'
      return false
    }
    const key: PrivateTrackKey = [owner, normalized.id]
    if (owner !== this.driftOwner() || this.tracks.has(normalized.id) || this.drift.stored(key) || !this.drift.wasPromoted(key)) {
      this.failure = 'track_conflict'
      return false
    }
    if (this.drift.isDamaged(key)) {
      this.failure = 'undecodable_track_protected'
      return false
    }
    return this.writeRows([{ key, baseline: undefined, next: normalized, requireDriftReceipt: true }], owner)
  }

  async saveMany(tracks: readonly Track[]): Promise<boolean> {
    const normalized = tracks.map(track => decodeTrack(track, Date.now()))
    if (normalized.some(track => track === undefined)) {
      this.failure = 'invalid_track'
      return false
    }
    const valid = normalized.filter(track => track !== undefined)
    if (new Set(valid.map(track => track.id)).size !== valid.length) {
      this.failure = 'duplicate_track_id'
      return false
    }
    const owner = this.driftOwner()
    const changes: TrackRowChange[] = []
    for (const track of valid) {
      const change = this.planSave(track, owner)
      if (typeof change === 'string') {
        this.failure = change
        return false
      }
      changes.push(change)
    }
    return this.writeRows(changes, owner)
  }

  private planSave(track: Track, owner: string | undefined): TrackRowChange | string {
    const id = track.id
    if (track.drift) {
      return owner === undefined ? 'drift_owner_required' : this.planDriftTrackSave(track, [owner, id])
    }
    if (this.protectedKeys.has(id)) return 'undecodable_track_protected'
    const baseline = this.tracks.get(id)
    if (!baseline && owner !== undefined && this.drift.find([owner, id])) return 'track_conflict'
    return { key: id, baseline, next: track }
  }

  private planDriftTrackSave(track: Track, key: PrivateTrackKey): TrackRowChange | string {
    const [owner] = key
    if (this.tracks.has(track.id) || track.origin === 'seeded') return 'invalid_track'
    if (this.drift.isDamaged(key)) return 'undecodable_track_protected'
    const baseline = this.drift.stored(key)
    if (baseline) return { key, baseline, next: track }
    if (this.drift.wasPromoted(key)) return 'drift_track_deleted'
    if (!this.drift.canReadLegacy(owner)) return 'undecodable_track_protected'
    const source = this.drift.legacySource(key)
    if (!source && this.drift.belongsToAnotherOwner(key)) return 'track_conflict'
    return { key, baseline, next: track, ...(source ? { source } : {}) }
  }

  /** Dedicated migration-only rewrite. Normal save still rejects imported row updates. */
  async consolidateInboxTracks(rewrites: readonly Track[], retired: readonly Track[], snapshots: readonly Track[] = []): Promise<boolean> {
    if (this.recoveryMode) return false
    const valid = rewrites.map(track => decodeTrack(track, this.decodeAt))
    if (valid.some(track => !track?.inboxCourse) || retired.some(track => track.origin !== 'imported' || !track.signedSource)) return false
    const updates = valid.filter(track => track !== undefined)
    const ids = [...updates.map(track => track.id), ...retired.map(track => track.id)]
    if (new Set(ids).size !== ids.length || ids.some(id => this.protectedKeys.has(id))) return false
    if (!ids.length) return true
    const expected = ids.map(id => ({ id, baseline: this.tracks.get(id) }))
    if (expected.some(item => item.baseline?.origin !== 'imported' || !item.baseline.signedSource)) return false
    for (const snapshot of [...retired, ...snapshots]) {
      if (!this.matchesStoredSnapshot(snapshot)) return false
      if (!expected.some(item => item.id === snapshot.id)) expected.push({ id: snapshot.id, baseline: snapshot })
    }
    return this.write(store => {
      let pending = expected.length
      for (const { id, baseline } of expected) {
        const request = store.get(id)
        request.onsuccess = () => {
          if (!sameTrack(request.result, baseline, this.decodeAt)) {
            store.transaction.abort()
            return
          }
          if (--pending !== 0) return
          putStoredCourses(store, updates)
          for (const track of retired) store.delete(track.id)
        }
      }
    }, () => {
      for (const track of updates) this.tracks.set(track.id, track)
      for (const track of retired) this.tracks.delete(track.id)
    })
  }

  private matchesStoredSnapshot(snapshot: Track): boolean {
    return sameTrack(snapshot, this.tracks.get(snapshot.id), this.decodeAt) && this.tracks.has(snapshot.id)
  }

  remove(id: TrackId): Promise<boolean> {
    if (this.protectedKeys.has(id)) {
      this.failure = 'undecodable_track_protected'
      return Promise.resolve(false)
    }
    const baseline = this.tracks.get(id)
    const owner = this.driftOwner()
    if (!baseline && owner !== undefined) {
      const key: PrivateTrackKey = [owner, id]
      if (this.drift.isDamaged(key)) {
        this.failure = 'undecodable_track_protected'
        return Promise.resolve(false)
      }
      if (this.drift.find(key)) {
        const scoped = this.drift.stored(key)
        const source = scoped ? undefined : this.drift.legacySource(key)
        return this.writeRows([{ key, baseline: scoped, next: undefined, ...(source ? { source } : {}) }], owner)
      }
    }
    return this.writeRows([{ key: id, baseline, next: undefined }], owner)
  }

  private writeRows(changes: readonly TrackRowChange[], owner: string | undefined): Promise<boolean> {
    const scoped = changes.some(({ key }) => Array.isArray(key))
    let rejection: string | null = null
    return this.write(store => {
      let pending = changes.length
      const accept = (failure: string | null) => {
        rejection ??= failure ?? (scoped && owner !== this.driftOwner() ? 'track_conflict' : null)
        if (rejection) store.transaction.abort()
        else if (--pending === 0) persistChanges(store, changes)
      }
      for (const change of changes) this.verifyRow(store, change, accept)
    }, () => {
      for (const change of changes) this.applyRow(change)
    }, () => rejection, scoped)
  }

  private verifyRow(store: IDBObjectStore, change: TrackRowChange, accept: (failure: string | null) => void): void {
    const { key, baseline, next } = change
    const request: IDBRequest<unknown> = store.get(key)
    request.onsuccess = () => {
      const persisted = request.result
      const content = rowContent(persisted, key)
      if (next && content && typeof content === 'object' && 'origin' in content && content.origin === 'imported') {
        accept('read_only_track')
      } else if (!sameTrack(persisted, baseline, this.decodeAt, key)) {
        accept('track_conflict')
      } else if (Array.isArray(key)) {
        this.verifyPrivateWrite(store, key, change, accept)
      } else accept(null)
    }
  }

  private verifyPrivateWrite(
    store: IDBObjectStore,
    key: PrivateTrackKey,
    { baseline, source, requireDriftReceipt = false }: TrackRowChange,
    accept: (failure: string | null) => void,
  ): void {
    const publicRow = store.getKey(key[1])
    publicRow.onsuccess = () => {
      if (publicRow.result !== undefined) accept('track_conflict')
      else if (baseline) accept(null)
      else {
        const receipt = store.transaction.objectStore(BACKUP).getKey(driftReceipt(key))
        receipt.onsuccess = () => {
          const hasReceipt = receipt.result !== undefined
          accept(hasReceipt !== requireDriftReceipt || (source && !this.drift.stillCurrent(source)) ? 'track_conflict' : null)
        }
      }
    }
  }

  private applyRow({ key, next, source }: TrackRowChange): void {
    if (Array.isArray(key)) {
      if (next) this.drift.save(key, next)
      else this.drift.remove(key)
      if (source) this.drift.receipt(key)
    } else if (next) this.tracks.set(next.id, next)
    else this.tracks.delete(key)
  }

  private async write(
    enqueue: (store: IDBObjectStore) => void,
    apply: () => void,
    rejection?: () => string | null,
    scoped = false,
  ): Promise<boolean> {
    this.failure = null
    try {
      const transaction = this.db.transaction(scoped ? [TRACKS, BACKUP] : TRACKS, 'readwrite')
      const completion = committed(transaction)
      try {
        enqueue(transaction.objectStore(TRACKS))
      } catch (error) {
        transaction.abort()
        // Wait for abort but report the original synchronous cause.
        await completion.catch(() => undefined)
        throw error
      }
      await completion
      apply()
      this.revision++
      return true
    } catch (error) {
      const expectedRejection = rejection?.()
      this.failure = expectedRejection ?? errorName(error)
      if (!expectedRejection) console.error('Track storage write failed.', this.failure)
      return false
    }
  }
}
