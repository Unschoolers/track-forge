import { CAR_IDS } from '../../../../src/domain/carId.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { canonicalOutfit, isCollectibleOutfit, isRetiredParticipationOutfit } from '../../../../src/domain/progression/outfits.js'
import { RACER_CARD_RARITIES, racerCardOutfit } from '../../../../src/domain/progression/racerCards.js'
import { decodeAvatarRewards } from '../../../../src/domain/progression/seasonalQuest.js'
import type { AvatarReward } from '../../../../src/domain/progression/seasonalFeature.js'
import { vehicleSkinSelection } from '../../../../src/domain/progression/vehicleSkins.js'
import { isWeeklyCupId, PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import type { GiftReceipt } from './cosmeticGiftStore.js'
import { isGiftKey } from './vehicleGiftRecord.js'
import { object } from './progress.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export function cardIdentity(id: string) {
  for (const car of CAR_IDS) {
    const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === id)
    if (rarity) return { car, rarity }
  }
}

type CardGiftRequest = { readonly key: string; readonly rewardKind: 'racer-card'; readonly rewardId: string; readonly release: number }
type AvatarGiftRequest = { readonly key: string; readonly rewardKind: 'avatar'; readonly rewardId: string; readonly release: string }
export type OutfitGiftRequest = CardGiftRequest | AvatarGiftRequest
export type OutfitGiftRecord = GiftReceipt & OutfitGiftRequest & {
  readonly kind: 'outfit-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly reward: AvatarReward
  readonly releaseEvidence: string
}
export type StoredOutfitGift = OutfitGiftRecord & { readonly _etag: string }

const eventPattern = /^[a-z0-9][a-z0-9-]{0,63}$/
const digestPattern = /^[a-f0-9]{64}$/

function giftableAvatar(id: string): boolean {
  return isCollectibleOutfit(id) && canonicalOutfit(id) === id && !isRetiredParticipationOutfit(id) &&
    !vehicleSkinSelection(id) && !cardIdentity(id)
}

function parseRequest(raw: unknown): OutfitGiftRequest | undefined {
  if (!object(raw) || !isGiftKey(raw.key) || typeof raw.rewardId !== 'string') return
  const { key, rewardId, release } = raw
  if (raw.rewardKind === 'racer-card' && cardIdentity(rewardId) && isWeeklyCupId(release) && release >= PODIUM_CUP_START)
    return { key, rewardId, release, rewardKind: 'racer-card' }
  if (raw.rewardKind === 'avatar' && giftableAvatar(rewardId) && typeof release === 'string' && eventPattern.test(release))
    return { key, rewardId, release, rewardKind: 'avatar' }
}
export function decodeOutfitGiftRequest(raw: unknown): OutfitGiftRequest {
  const request = object(raw) && Object.keys(raw).length === 4 ? parseRequest(raw) : undefined
  if (!request) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid outfit gift request.')
  return request
}
export function outfitGiftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:outfit:${key}`
}
function validTime(time: unknown): time is number {
  return typeof time === 'number' && Number.isSafeInteger(time) && time >= 0
}
function validClaim(row: StoredOutfitGift): boolean {
  if (row.status === 'issued') return row.claimedAt === undefined
  return (row.status === 'claimed' || row.status === 'already-owned') && validTime(row.claimedAt) &&
    row.claimedAt >= row.issuedAt && row.claimedAt < row.expiresAt
}
function validReward(row: OutfitGiftRecord): boolean {
  const reward = decodeAvatarRewards([row.reward], [row.rewardId])?.[0]
  if (!reward) return false
  return row.rewardKind === 'avatar' || cardIdentity(row.rewardId)?.rarity === reward.rarity
}
function validRelease(value: unknown): boolean {
  return typeof value === 'string' && digestPattern.test(value)
}
export function validateOutfitGift(row: StoredOutfitGift, userId: string, key: string): StoredOutfitGift {
  if (row.id !== outfitGiftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'outfit-gift' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      typeof row._etag !== 'string' || !row._etag || !parseRequest(row) || !validReward(row) ||
      !validRelease(row.releaseEvidence) || !validTime(row.issuedAt) ||
      row.expiresAt !== row.issuedAt + INBOX_RETENTION_MS || !validClaim(row))
    throw new Error('Invalid stored outfit gift.')
  return row
}

export function createOutfitGift(userId: string, request: OutfitGiftRequest, evidence: { reward: AvatarReward; digest: string }, now: number): OutfitGiftRecord {
  if (!validTime(now) || !validTime(now + INBOX_RETENTION_MS) || !validRelease(evidence.digest))
    throw new Error('Invalid gift release evidence.')
  const record: OutfitGiftRecord = { id: outfitGiftId(request.key), userId, kind: 'outfit-gift', schemaVersion: 1,
    ttl: -1, ...request, reward: evidence.reward, releaseEvidence: evidence.digest, issuedAt: now,
    expiresAt: now + INBOX_RETENTION_MS, status: 'issued' }
  if (!validReward(record)) throw new Error('Invalid gift reward evidence.')
  return record
}
