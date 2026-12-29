import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import { ghostRaceKey } from '@/application/race/ghostReplay'
import { CAR_IDS, type Track, type TrackId } from '@/domain/model'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { hashCourseLayout, matchingChallengeCourse, signedCourseFingerprint } from './challengeCourseIdentity'

export const INBOX_RETIREMENTS_KEY = 'trackforge-inbox-track-retirements-v1'

/** An unscoped startup migration may process all accounts. A sync pass may not. */
export function belongsToOtherInboxOwner(track: Track, owner: string | undefined): boolean {
  const origin = track.inboxChallengeOrigin
  return owner !== undefined && origin !== undefined && origin.owner !== owner
}

export interface InboxTrackRetirement {
  readonly owner: string
  readonly canonicalId: TrackId
  readonly fingerprint: string
  readonly layoutHash: string
  readonly ghostKeys: Readonly<Record<string, string>>
}

export function validRetirement(value: unknown): value is InboxTrackRetirement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Partial<InboxTrackRetirement>
  return typeof row.owner === 'string' && !!row.owner.trim() && row.owner.length <= 256 && typeof row.canonicalId === 'string' && !!row.canonicalId && row.canonicalId.length <= 512 &&
    typeof row.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(row.fingerprint) &&
    typeof row.layoutHash === 'string' && /^[a-f0-9]{64}$/.test(row.layoutHash) && !!row.ghostKeys && typeof row.ghostKeys === 'object' &&
    !Array.isArray(row.ghostKeys) && Object.entries(row.ghostKeys).length <= CAR_IDS.length * RACE_LAP_COUNTS.length * 10 &&
    Object.entries(row.ghostKeys).every(([key, target]) => !!key && key.length <= 512 && typeof target === 'string' && target.length <= 512)
}

function readJournal(storage: KeyValueStore, key: string, owner?: string): Record<string, InboxTrackRetirement> {
  const source = readStorageValue(storage, key)
  if (source === undefined) throw new Error('Could not read track retirement journal.')
  const raw: unknown = JSON.parse(source ?? '{}')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.values(raw).some(row => !validRetirement(row) || (owner !== undefined && row.owner !== owner))) throw new Error('Invalid track retirement journal.')
  return raw as Record<string, InboxTrackRetirement>
}

export function readInboxRetirements(storage: KeyValueStore): Record<string, InboxTrackRetirement> {
  return readJournal(storage, INBOX_RETIREMENTS_KEY)
}

export async function proveInboxRetirement(source: Track, target: Track, canonicalOwner?: string): Promise<InboxTrackRetirement | undefined> {
  if (belongsToOtherInboxOwner(target, canonicalOwner)) return undefined
  const owner = source.inboxChallengeOrigin?.owner ?? canonicalOwner
  if (!owner || source.origin !== 'imported' || source.id === target.id ||
      (canonicalOwner && owner !== canonicalOwner) ||
      (source.shortCode && source.shortCode !== target.shortCode)) return undefined
  const identity = await matchingChallengeCourse(source, target)
  if (!identity) return undefined
  const keys: Record<string, string> = {}
  for (const car of CAR_IDS) for (const laps of RACE_LAP_COUNTS) {
    keys[ghostRaceKey(source, { car, laps })] = ghostRaceKey(target, { car, laps })
  }
  return { owner, canonicalId: target.id, fingerprint: await signedCourseFingerprint(identity), layoutHash: await hashCourseLayout(identity.layout), ghostKeys: keys }
}

export async function createInboxRetirement(source: Track, target: Track, canonicalOwner?: string): Promise<InboxTrackRetirement> {
  const proof = await proveInboxRetirement(source, target, canonicalOwner)
  if (!proof) throw new Error('Cannot retire an unverified course.')
  return proof
}


/** Canonical rows have no private owner field. Scope their aliases to the sync account. */
export function inboxRetirementsForOwnerKey(owner: string): string {
  return `${INBOX_RETIREMENTS_KEY}:${owner}`
}

function readAccountJournal(storage: KeyValueStore, owner: string): Record<string, InboxTrackRetirement> {
  return readJournal(storage, inboxRetirementsForOwnerKey(owner), owner)
}

export function readAccountInboxRetirements(storage: KeyValueStore, owner: string): Record<string, InboxTrackRetirement> {
  const legacy = Object.entries(readInboxRetirements(storage)).filter(([, row]) => row.owner === owner)
  return flattenInboxRetirements({ ...Object.fromEntries(legacy), ...readAccountJournal(storage, owner) })
}

/** One owner-scoped journal for new aliases; the legacy journal remains readable. */
export function saveInboxRetirements(storage: KeyValueStore, entries: readonly (readonly [string, InboxTrackRetirement])[]): void {
  for (const owner of new Set(entries.map(([, row]) => row.owner))) {
    const rows = { ...readAccountInboxRetirements(storage, owner), ...Object.fromEntries(entries.filter(([, row]) => row.owner === owner)) }
    if (!storage.set(inboxRetirementsForOwnerKey(owner), JSON.stringify(flattenInboxRetirements(rows)))) {
      throw new Error('Could not persist track retirement journal.')
    }
  }
}

/** A verified cloud destination supersedes a provisional device alias for the
 * same course. Clear the reverse edge before consolidating to avoid a cycle. */
export function releasePinnedInboxDestination(storage: KeyValueStore, proof: InboxTrackRetirement): void {
  const key = proof.canonicalId
  const legacy = readInboxRetirements(storage)
  const account = readAccountJournal(storage, proof.owner)
  for (const [journal, storageKey] of [[legacy, INBOX_RETIREMENTS_KEY], [account, inboxRetirementsForOwnerKey(proof.owner)]] as const) {
    const old = Object.hasOwn(journal, key) ? journal[key] : undefined
    if (!old || old.owner !== proof.owner) continue
    if (old.fingerprint !== proof.fingerprint || old.layoutHash !== proof.layoutHash) throw new Error('Pinned track identity differs from local retirement.')
    delete journal[key]
    if (!storage.set(storageKey, JSON.stringify(journal))) throw new Error('Could not release provisional track retirement.')
  }
}

/** Resolve old aliases when a previously canonical row is itself retired. */
export function flattenInboxRetirements(rows: Record<string, InboxTrackRetirement>): Record<string, InboxTrackRetirement> {
  const result: Record<string, InboxTrackRetirement> = Object.create(null) as Record<string, InboxTrackRetirement>
  for (const [id, row] of Object.entries(rows)) {
    let resolved = row
    const seen = new Set([id])
    while (Object.hasOwn(rows, resolved.canonicalId)) {
      if (seen.has(resolved.canonicalId)) throw new Error('Track retirement cycle.')
      seen.add(resolved.canonicalId)
      const next = rows[resolved.canonicalId]
      if (!next) throw new Error('Missing canonical track retirement.')
      if (next.owner !== row.owner || next.layoutHash !== row.layoutHash || next.fingerprint !== row.fingerprint) throw new Error('Incompatible track retirement chain.')
      const ghostKeys = Object.fromEntries(Object.entries(resolved.ghostKeys).map(([source, target]) => [source, next.ghostKeys[target] ?? target]))
      resolved = { ...resolved, canonicalId: next.canonicalId, ghostKeys }
    }
    result[id] = resolved
  }
  return result
}
