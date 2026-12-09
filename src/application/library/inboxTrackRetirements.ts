import type { KeyValueStore } from '@/application/ports/storage'
import { ghostRaceKey } from '@/application/race/ghostReplay'
import { CAR_IDS, type Track, type TrackId } from '@/domain/model'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { challengeCourseLayout, hashCourseLayout, signedCourseFingerprint, verifiedChallengeCourse } from './challengeCourseIdentity'

export const INBOX_RETIREMENTS_KEY = 'trackforge-inbox-track-retirements-v1'

export interface InboxTrackRetirement {
  readonly owner: string
  readonly canonicalId: TrackId
  readonly fingerprint: string
  readonly layoutHash: string
  readonly ghostKeys: Readonly<Record<string, string>>
}

function validRetirement(value: unknown): value is InboxTrackRetirement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Partial<InboxTrackRetirement>
  return typeof row.owner === 'string' && !!row.owner && typeof row.canonicalId === 'string' && !!row.canonicalId &&
    typeof row.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(row.fingerprint) &&
    typeof row.layoutHash === 'string' && /^[a-f0-9]{64}$/.test(row.layoutHash) && !!row.ghostKeys && typeof row.ghostKeys === 'object' &&
    !Array.isArray(row.ghostKeys) && Object.values(row.ghostKeys).every(key => typeof key === 'string' && key.length <= 512)
}

export function readInboxRetirements(storage: KeyValueStore): Record<string, InboxTrackRetirement> {
  const raw: unknown = JSON.parse(storage.get(INBOX_RETIREMENTS_KEY) ?? '{}')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.values(raw).some(value => !validRetirement(value))) throw new Error('Invalid track retirement journal.')
  return raw as Record<string, InboxTrackRetirement>
}

export async function createInboxRetirement(source: Track, target: Track): Promise<InboxTrackRetirement> {
  const owner = source.inboxChallengeOrigin?.owner
  if (!owner) throw new Error('Retirement has no challenge owner.')
  const keys: Record<string, string> = {}
  for (const car of CAR_IDS) for (const laps of RACE_LAP_COUNTS) {
    keys[ghostRaceKey(source, { car, laps })] = ghostRaceKey(target, { car, laps })
  }
  const identity = await verifiedChallengeCourse(source)
  const layout = challengeCourseLayout(target)
  if (!identity || !layout || identity.layout !== layout) throw new Error('Cannot retire an unverified course.')
  return { owner, canonicalId: target.id, fingerprint: await signedCourseFingerprint(identity), layoutHash: await hashCourseLayout(layout), ghostKeys: keys }
}

