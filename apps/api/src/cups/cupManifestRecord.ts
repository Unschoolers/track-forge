import { decodeRacerRef } from '../../../../src/domain/contentStudio/racers.js'
import { decodeCupSnapshot, isVerifiedCup, validCupDisplayTitle, validCupRewardOverride, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupSnapshotRevision, cupWeekPartition, type HistoricalCupManifest } from './historicalCupManifest.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

type Admission = 'open' | 'locked' | 'closed'
export type CupManifest = Omit<HistoricalCupManifest, 'admission'> & {
  readonly admission: Admission
  readonly racerAwardDistribution?: 'pending' | 'started'
}
export type CupEditCommitted = (week: number, previousRevision: string) => Promise<void>
export type StoredManifest = CupManifest & { readonly _etag: string }
export type RevisionRecord = Omit<CupManifest, 'id' | 'kind' | 'admission' | 'racerAwardDistribution'> & {
  readonly id: string
  readonly kind: 'weekly-cup-revision'
}


function validManifestIdentity(row: StoredManifest, snapshot: CupSnapshot, week: number): boolean {
  return snapshot.week === week && row.id === 'manifest' && row.userId === cupWeekPartition(week) &&
    row.kind === 'weekly-cup-manifest' && row.schemaVersion === 1 && row.ttl === -1 &&
    ['open', 'locked', 'closed'].includes(row.admission) && !!row._etag && row.revision === cupSnapshotRevision(snapshot)
}

function decodeManifestPresentation(row: StoredManifest, snapshot: CupSnapshot) {
  if (row.displayTitle !== undefined && !validCupDisplayTitle(row.displayTitle)) throw new Error('Invalid stored Cup display title.')
  const racerReward = row.racerReward === undefined ? undefined : decodeRacerRef(row.racerReward)
  const override = row.rewardOverride
  if (override !== undefined && !validCupRewardOverride(override, snapshot.car)) throw new Error('Invalid stored Cup reward override.')
  const rewardOverride = override === undefined || override === null ? override : { skinId: override.skinId, topRank: override.topRank }
  return { ...(racerReward === undefined ? {} : { racerReward }), ...(rewardOverride === undefined ? {} : { rewardOverride }) }
}

export function decodeStoredCupManifest(row: StoredManifest | undefined, week: number): StoredManifest {
  if (!row) throw new Error('Missing Cup manifest resource.')
  const snapshot = decodeCupSnapshot(row.snapshot)
  if (!snapshot || !validManifestIdentity(row, snapshot, week)) throw new Error('Invalid stored Cup manifest.')
  if (row.racerAwardDistribution !== undefined && row.racerAwardDistribution !== 'pending' && row.racerAwardDistribution !== 'started')
    throw new Error('Invalid Cup award distribution marker.')
  return { ...row, snapshot, ...decodeManifestPresentation(row, snapshot) }
}

export function openManifest(value: CupSnapshot, certified = false): CupManifest {
  const snapshot = decodeCupSnapshot(value)
  if (!snapshot) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup configuration.')
  if (isVerifiedCup(snapshot) && !certified) throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup publication requires the completed scoring pipeline.')
  return { id: 'manifest', userId: cupWeekPartition(snapshot.week), kind: 'weekly-cup-manifest',
    schemaVersion: 1, revision: cupSnapshotRevision(snapshot), snapshot, admission: 'open', ttl: -1 }
}

export function cupRevisionRecord(manifest: CupManifest): RevisionRecord {
  return { id: `revision:${manifest.revision}`, userId: manifest.userId,
    kind: 'weekly-cup-revision', schemaVersion: 1, revision: manifest.revision, snapshot: manifest.snapshot, ttl: -1 }
}
