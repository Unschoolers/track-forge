import type { ApiConfig } from '../infrastructure/config.js'
import { authorityReadOptions } from '../infrastructure/cosmosAuthority.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { weeklyBoardPartition } from './cupPodium.js'
import { isRetiredCupScore, UNRANKED_CUP_RETIREMENT, WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { readCupManifest } from './weeklyCupManifestStore.js'

export { UNRANKED_CUP_RETIREMENT } from './cupScoreRecordKinds.js'
const MAX_ATTEMPTS = 5

interface ScoreAddress {
  readonly id: string
  readonly leaderboardId: string
}
type Retirement = ScoreAddress & (
  { readonly kind: typeof UNRANKED_CUP_RETIREMENT } |
  { readonly kind: typeof WITHDRAWN_CUP_RANK; readonly car: CarId; readonly timeMs: number; readonly erased?: true }
)
type StoredScore = ScoreAddress & { readonly kind: string; readonly userId?: string; readonly revision?: string;
  readonly erased?: true; readonly projectionId?: string; readonly car?: CarId; readonly timeMs?: number; readonly _etag?: string }

export function verifiedCupScoreAddress(userId: string, week: number): ScoreAddress {
  const leaderboardId = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
  return { leaderboardId, id: digest(JSON.stringify(['casual-cup-best', leaderboardId, userId])) }
}

async function readRecord(config: ApiConfig, address: ScoreAddress): Promise<StoredScore | undefined> {
  const options = await authorityReadOptions(config, 'records', address.leaderboardId)
  try {
    const { resource, statusCode } = await withCosmosRetry(() => cosmosContainer(config, 'records')
      .item(address.id, address.leaderboardId).read<StoredScore>({ ...options }))
    if (statusCode === 404 && resource === undefined) return
    if (!resource?._etag || resource.id !== address.id || resource.leaderboardId !== address.leaderboardId)
      throw new Error('Invalid verified Cup record address.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

function retirementRecord(address: ScoreAddress, current: StoredScore | undefined, userId: string, revision: string): Retirement {
  if (!current) return { ...address, kind: UNRANKED_CUP_RETIREMENT }
  if (current.kind !== 'casual-cup-best' || current.userId !== userId || current.revision !== revision ||
      !isDigest(current.projectionId) || !isCarId(current.car) || typeof current.timeMs !== 'number' ||
      !Number.isSafeInteger(current.timeMs) || current.timeMs < 1)
    throw new Error('Cannot retire an unrelated Cup score.')
  // No identity, replay, proof pointer or projection ID survives retirement.
  // Already-published rank facts remain stable even across the closure boundary.
  return { ...address, kind: WITHDRAWN_CUP_RANK, car: current.car, timeMs: current.timeMs }
}

function sameRetirement(current: StoredScore | undefined, desired: Retirement): boolean {
  if (!current || current.kind !== desired.kind || current.userId !== undefined) return false
  return desired.kind === UNRANKED_CUP_RETIREMENT ||
    (current.car === desired.car && current.timeMs === desired.timeMs && current.erased === desired.erased)
}

async function writeRetirement(config: ApiConfig, current: StoredScore | undefined, next: Retirement): Promise<boolean> {
  const container = cosmosContainer(config, 'records')
  try {
    if (current?._etag) {
      await withCosmosRetry(() => container.item(next.id, next.leaderboardId).replace(next,
        { accessCondition: { type: 'IfMatch', condition: current._etag ?? '' } }))
    } else await withCosmosRetry(() => container.items.create(next))
    return true
  } catch (error) {
    const saved = await readRecord(config, next)
    if (sameRetirement(saved, next)) return true
    if (isConflictError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

function nextRetirement(address: ScoreAddress, current: StoredScore | undefined, userId: string,
  revision: string, erase: boolean): Retirement | undefined {
  if (current && isRetiredCupScore(current)) {
    if (current.userId !== undefined) throw new Error('Retired Cup score retains an owner.')
    if (!erase || current.kind === UNRANKED_CUP_RETIREMENT || current.erased === true) return
    if (!isCarId(current.car) || typeof current.timeMs !== 'number' || !Number.isSafeInteger(current.timeMs) || current.timeMs < 1)
      throw new Error('Invalid retired Cup rank.')
    return { ...address, kind: WITHDRAWN_CUP_RANK, car: current.car, timeMs: current.timeMs, erased: true }
  }
  const retired = retirementRecord(address, current, userId, revision)
  return erase && retired.kind === WITHDRAWN_CUP_RANK ? { ...retired, erased: true } : retired
}

/** The exact board record prevents stale publication, and rank facts remain
 * stable after withdrawal or erasure. Erased ranks cannot authorize rewards. */
export async function retireVerifiedCupScore(config: ApiConfig, userId: string, week: number, revision: string, erase = false): Promise<void> {
  const manifest = await readCupManifest(config, week, 'Strong')
  if (!manifest || !isVerifiedCup(manifest.snapshot) || manifest.revision !== revision)
    throw new Error('Verified Cup retirement revision changed.')
  const address = verifiedCupScoreAddress(userId, week)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await readRecord(config, address)
    const next = nextRetirement(address, current, userId, revision, erase)
    if (!next || await writeRetirement(config, current, next)) return
  }
  throw new Error('Verified Cup score changed repeatedly during retirement.')
}
