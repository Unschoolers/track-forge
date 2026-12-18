import { decodeRacerRef } from '../../../../src/domain/contentStudio/racers.js'
import { decodeCupSnapshot, isVerifiedCup, validCupDisplayTitle, validCupRewardOverride, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupSnapshotRevision, cupWeekPartition, type HistoricalCupManifest } from './historicalCupManifest.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

type Admission = 'open' | 'locked' | 'closed'
export type CupManifest = Omit<HistoricalCupManifest, 'admission'> & { readonly admission: Admission }
export type StoredManifest = CupManifest & { readonly _etag: string }
export type RevisionRecord = Omit<CupManifest, 'id' | 'kind' | 'admission'> & {
  readonly id: string
  readonly kind: 'weekly-cup-revision'
}


function decodeManifestRacer(row: StoredManifest) {
  return row.racerReward === undefined ? undefined : decodeRacerRef(row.racerReward)
}

export function decodeStoredCupManifest(row: StoredManifest | undefined, week: number): StoredManifest {
  if (!row) throw new Error('Missing Cup manifest resource.')
  const snapshot = decodeCupSnapshot(row.snapshot)
  if (!snapshot || snapshot.week !== week || row.id !== 'manifest' || row.userId !== cupWeekPartition(week) ||
      row.kind !== 'weekly-cup-manifest' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      !['open', 'locked', 'closed'].includes(row.admission) || !row._etag || row.revision !== cupSnapshotRevision(snapshot))
    throw new Error('Invalid stored Cup manifest.')
  if (row.displayTitle !== undefined && !validCupDisplayTitle(row.displayTitle)) throw new Error('Invalid stored Cup display title.')
  const racerReward = decodeManifestRacer(row)
  const override = row.rewardOverride
  if (override !== undefined && !validCupRewardOverride(override, snapshot.car)) throw new Error('Invalid stored Cup reward override.')
  const rewardOverride = override === undefined || override === null ? override : { skinId: override.skinId, topRank: override.topRank }
  return { ...row, snapshot, ...(racerReward === undefined ? {} : { racerReward }), ...(rewardOverride === undefined ? {} : { rewardOverride }) }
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
