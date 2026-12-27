import type { TrackStore } from '@/application/ports/storage'
import type { Track, TrackId } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { BrowserTrackRepository } from './trackRepository'
import { STORAGE_KEYS } from './storageKeys'
import { TrackRecoveryRequiredError, type UndecodableTrack } from './trackLibraryRecovery'

const DATABASE = 'trackforge-track-library'
const TRACKS = 'tracks'
const BACKUP = 'legacyBackup'
const LEGACY_KEYS = [STORAGE_KEYS.tracks, STORAGE_KEYS.legacyTracks, STORAGE_KEYS.trackMigration, ...STORAGE_KEYS.legacyAutosaves]

type LegacyRecord = { key: string; value: string }

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
    ? error.name : 'storage_error'
}

function sameTrack(left: unknown, right: Track | undefined, decodeAt: number): boolean {
  if (right === undefined) return left === undefined
  const decoded = decodeTrack(left, decodeAt)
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

async function readTrackRows(db: IDBDatabase): Promise<{ values: unknown[]; keys: IDBValidKey[] }> {
  const store = db.transaction(TRACKS, 'readonly').objectStore(TRACKS)
  // Issue both reads within the same transaction before awaiting either.
  const values = readRequest<unknown[]>(store.getAll(), 'Could not read track storage.')
  const keys = readRequest(store.getAllKeys(), 'Could not read track keys.')
  const [valueRows, keyRows] = await Promise.all([values, keys])
  return { values: valueRows, keys: keyRows }
}

function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  const request: IDBRequest<T[]> = db.transaction(store, 'readonly').objectStore(store).getAll()
  return readRequest(request, 'Could not read track storage.')
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new DOMException('Track transaction aborted.', 'AbortError'))
  })
}

function openDatabase(factory: IDBFactory, legacy: Storage): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, 1)
    let blocked = false
    let migrationError: unknown
    request.onupgradeneeded = () => {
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
  for (const { key, value } of await readAll<LegacyRecord>(db, BACKUP)) {
    try {
      if (legacy.getItem(key) === value) legacy.removeItem(key)
    } catch (error) {
      console.error('Could not clean up migrated track storage.', errorName(error))
    }
  }
}

/** Hydrated reads stay synchronous; writes publish to the cache only on commit. */
export class IndexedDbTrackRepository implements TrackStore {
  private failure: string | null = null
  private revision = 0

  syncRevision(): number { return this.revision }
  private readonly tracks = new Map<TrackId, Track>()
  private readonly protectedKeys: ReadonlySet<string>

  private constructor(
    private readonly db: IDBDatabase,
    tracks: readonly Track[],
    private readonly decodeAt: number,
    protectedKeys: ReadonlySet<string> = new Set(),
    private readonly recoveryMode = false,
  ) {
    this.protectedKeys = protectedKeys
    for (const track of tracks) this.tracks.set(track.id, track)
    db.onversionchange = () => db.close()
  }

  static async open(legacy: Storage = window.localStorage, factory: IDBFactory = indexedDB, recoverUndecodable = false): Promise<IndexedDbTrackRepository> {
    const db = await openDatabase(factory, legacy)
    try {
      const { values: records, keys } = await readTrackRows(db)
      const decodeAt = Date.now()
      const tracks: Track[] = []
      const invalid: UndecodableTrack[] = []
      if (keys.length !== records.length) throw new Error('Track records and keys could not be read consistently.')
      records.forEach((value, index) => {
        const track = decodeTrack(value, decodeAt)
        if (track) tracks.push(track)
        else {
          const key = keys[index]
          if (key === undefined) throw new Error('Track record key is missing.')
          invalid.push({ key, value })
        }
      })
      if (invalid.length && !recoverUndecodable) throw new TrackRecoveryRequiredError(invalid)
      const protectedKeys = new Set(invalid.flatMap(row => typeof row.key === 'string' ? [row.key] : []))
      const repository = new IndexedDbTrackRepository(db, tracks, decodeAt, protectedKeys, invalid.length > 0)
      // Free the old quota only after reading the committed database. Keep an
      // exact backup. Never remove a source that changed since migration.
      if (invalid.length === 0) await cleanupMigratedStorage(db, legacy)
      return repository
    } catch (error) {
      db.close()
      throw error
    }
  }

  list(): readonly Track[] {
    return [...this.tracks.values()].map(track => structuredClone(track))
  }

  find(id: TrackId): Track | undefined {
    const track = this.tracks.get(id)
    return track ? structuredClone(track) : undefined
  }

  failureReason(): string | null { return this.failure }

  isInRecoveryMode(): boolean { return this.recoveryMode }

  save(track: Track): Promise<boolean> { return this.saveMany([track]) }

  async saveMany(tracks: readonly Track[]): Promise<boolean> {
    if (tracks.some(track => this.protectedKeys.has(track.id))) {
      this.failure = 'undecodable_track_protected'
      return false
    }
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
    // The expected state belongs to the operation, not to a later transaction
    // callback that may observe this instance's cache after another write.
    const expected = valid.map(track => ({ track, baseline: this.tracks.get(track.id) }))
    let readOnlyCollision = false
    let conflict = false
    return this.write(store => {
      // Compare each row with the version this repository hydrated. This
      // prevents stale windows from overwriting edits or resurrecting deletes.
      const transaction = store.transaction
      let pending = expected.length
      let rejected = false
      for (const { track, baseline } of expected) {
        const request: IDBRequest<ReturnType<typeof encodeStoredCourse> | undefined> = store.get(track.id)
        request.onsuccess = () => {
          const persisted = request.result
          if (isSharedTrack(persisted)) {
            readOnlyCollision = true
            rejected = true
          } else if (!sameTrack(persisted, baseline, this.decodeAt)) {
            conflict = true
            rejected = true
          }
          pending--
          if (rejected) {
            transaction.abort()
          } else if (pending === 0) {
            putStoredCourses(store, valid)
          }
        }
      }
    }, () => {
      for (const track of valid) this.tracks.set(track.id, track)
    }, () => readOnlyCollision ? 'read_only_track' : conflict ? 'track_conflict' : null)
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
    let conflict = false
    return this.write(store => {
      const transaction = store.transaction
      const request: IDBRequest<unknown> = store.get(id)
      request.onsuccess = () => {
        const persisted = request.result
        if (!sameTrack(persisted, baseline, this.decodeAt)) {
          conflict = true
          transaction.abort()
        } else {
          store.delete(id)
        }
      }
    }, () => { this.tracks.delete(id) }, () => conflict ? 'track_conflict' : null)
  }

  private async write(
    enqueue: (store: IDBObjectStore) => void,
    apply: () => void,
    rejection?: () => string | null,
  ): Promise<boolean> {
    this.failure = null
    try {
      const transaction = this.db.transaction(TRACKS, 'readwrite')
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
