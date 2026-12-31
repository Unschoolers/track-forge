import { asTrackId, type Track, type TrackId } from '@/domain/model'
import { driftOwnerKey } from './storageKeys'
import { decodeLegacyDriftCourses } from './driftCourseRepository'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'

const RECEIPT_PREFIX = 'drift-receipt:'
const PRIVATE_KEY_PARTS = 2
const UNREADABLE_COURSES = 'Could not read saved Drift courses on this device.'

export type PrivateTrackKey = [owner: string, id: string]
export type TrackRowKey = TrackId | PrivateTrackKey
export type LegacyDriftSource = { readonly key: string; readonly value: string }
type LegacyTracks = {
  readonly source?: LegacyDriftSource
  readonly tracks: readonly Track[]
  readonly problem?: string
}

export function privateTrackKey(key: IDBValidKey): key is PrivateTrackKey {
  return Array.isArray(key) && key.length === PRIVATE_KEY_PARTS && key.every(part => typeof part === 'string')
}

export function driftReceipt(key: PrivateTrackKey): string {
  return `${RECEIPT_PREFIX}${JSON.stringify(key)}`
}

export function isDriftReceipt(key: IDBValidKey): key is string {
  return typeof key === 'string' && key.startsWith(RECEIPT_PREFIX)
}

/** Only these owner-scoped rows can expose Drift courses from IndexedDB. */
export class IndexedDbDriftRows {
  private readonly tracks = new Map<string, Map<string, Track>>()
  private readonly damaged = new Set<string>()
  private readonly damagedOwners = new Set<string>()
  private cachedLegacy: LegacyTracks | undefined

  constructor(private readonly legacy: Storage, private readonly receipts: Set<string>) {}

  list(owner: string): readonly Track[] {
    const stored = this.tracks.get(owner)
    const local = this.readLegacy(owner).tracks.filter(({ id }) =>
      !stored?.has(id) && !this.receipts.has(driftReceipt([owner, id])) && !this.isDamaged([owner, id]))
    return [...(stored?.values() ?? []), ...local]
  }

  stored([owner, id]: PrivateTrackKey): Track | undefined {
    return this.tracks.get(owner)?.get(id)
  }

  legacySource([owner, id]: PrivateTrackKey): LegacyDriftSource | undefined {
    const source = this.readLegacy(owner)
    return source.tracks.some(track => track.id === id) ? source.source : undefined
  }

  find([owner, id]: PrivateTrackKey): Track | undefined {
    const key: PrivateTrackKey = [owner, id]
    const stored = this.stored(key)
    if (stored || this.receipts.has(driftReceipt(key)) || this.isDamaged(key)) return stored
    return this.readLegacy(owner).tracks.find(track => track.id === id)
  }

  save([owner, id]: PrivateTrackKey, track: Track): void {
    const existing = this.tracks.get(owner)
    if (existing) existing.set(id, track)
    else this.tracks.set(owner, new Map([[id, track]]))
  }

  remove([owner, id]: PrivateTrackKey): void {
    this.tracks.get(owner)?.delete(id)
  }

  receipt(key: PrivateTrackKey): void {
    this.receipts.add(driftReceipt(key))
  }

  wasPromoted(key: PrivateTrackKey): boolean {
    return this.receipts.has(driftReceipt(key))
  }

  markDamaged(key: PrivateTrackKey): void {
    this.damaged.add(driftReceipt(key))
    this.damagedOwners.add(key[0])
  }

  isDamaged(key: PrivateTrackKey): boolean {
    return this.damaged.has(driftReceipt(key))
  }

  belongsToAnotherOwner([owner, id]: PrivateTrackKey): boolean {
    return [...this.tracks].some(([other, tracks]) => other !== owner && tracks.has(id))
  }

  problem(owner: string): string | undefined {
    return this.damagedOwners.has(owner) ? UNREADABLE_COURSES : this.readLegacy(owner).problem
  }

  canReadLegacy(owner: string): boolean {
    return this.readLegacy(owner).problem === undefined
  }

  stillCurrent({ key, value }: LegacyDriftSource): boolean {
    try {
      return this.legacy.getItem(key) === value
    } catch {
      return false
    }
  }

  private readLegacy(owner: string): LegacyTracks {
    try {
      const key = driftOwnerKey('adminDriftCourses', owner)
      const value = this.legacy.getItem(key)
      if (value === null) return { tracks: [] }
      if (this.cachedLegacy?.source?.key === key && this.cachedLegacy.source.value === value) return this.cachedLegacy
      const source = { key, value }
      this.cachedLegacy = { source, tracks: decodeLegacyDriftCourses(value).map(({ layout, id, name, revision }) =>
        ({ ...trackFromDriftLayout(layout, name), id: asTrackId(id), origin: 'local', raceRevision: revision })) }
      return this.cachedLegacy
    } catch {
      return { tracks: [], problem: UNREADABLE_COURSES }
    }
  }
}
