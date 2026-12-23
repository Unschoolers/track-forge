import type { GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import type { ItemDefinition } from '@azure/cosmos'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { giftId, normalizeGiftMessage } from './giftReceipt.js'
import { decodeVehicleGiftRequest, validateVehicleGift, type VehicleGiftRecord, type StoredVehicleGift } from './vehicleGiftRecord.js'
import { decodeOutfitGiftRequest, validateOutfitGift, type OutfitGiftRecord, type StoredOutfitGift } from './outfitGiftRecord.js'
import { decodePaintGiftRequest, validatePaintGift, type PaintGiftRecord, type StoredPaintGift } from './paintGiftRecord.js'
import { issueVehicleGift, claimVehicleGift, revokeVehicleGift } from './vehicleGiftStore.js'
import { issueOutfitGift, claimOutfitGift, revokeOutfitGift } from './outfitGiftStore.js'
import { issuePaintGift, claimPaintGift, revokePaintGift } from './paintGiftStore.js'
import { issueReactionGift, claimReactionGift, revokeReactionGift, decodeReactionGiftRequest, validateReactionGift, type ReactionGiftRecord } from './reactionGiftStore.js'

import { claimShopGift, issueShopGift, revokeShopGift, validateShopGift, type ShopGiftRecord, type StoredShopGift } from './shopGiftStore.js'

export type GiftRecord = VehicleGiftRecord | OutfitGiftRecord | ReactionGiftRecord | PaintGiftRecord | ShopGiftRecord
export type StoredGiftRecord = GiftRecord & { readonly _etag: string }

export function isLightTrailsGift(record: GiftRecord): boolean {
  return record.kind === 'shop-gift' && record.rewardKind === 'shop-cosmetic' && record.shopKey.item === 'lightTrails'
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function invalidRequest(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift request.')
}

/** Each adapter validates the complete stored document for its own kind. */
export function validateGiftRecord(raw: unknown, userId: string, key: string): StoredGiftRecord {
  if (!object(raw)) throw new Error('Invalid stored gift.')
  switch (raw.kind) {
    case 'vehicle-gift': return validateVehicleGift(raw as unknown as StoredVehicleGift, userId, key)
    case 'outfit-gift': return validateOutfitGift(raw as unknown as StoredOutfitGift, userId, key)
    case 'paint-gift': return validatePaintGift(raw as unknown as StoredPaintGift, userId, key)
    case 'reaction-gift': return validateReactionGift(raw as unknown as ReactionGiftRecord & { readonly _etag: string }, userId, key)
    case 'shop-gift': return validateShopGift(raw as unknown as StoredShopGift, userId, key)
    default: throw new Error('Invalid stored gift kind.')
  }
}

/** Read the single recipient-partition receipt before choosing an adapter. */
async function readGift(config: ApiConfig, userId: string, key: string, version: GiftProtocolVersion): Promise<StoredGiftRecord> {
  const id = giftId(key)
  let resource: unknown
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<ItemDefinition>())
    resource = response.resource
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
  if (!resource || (version === 1 && object(resource) && resource.kind === 'shop-gift'))
    throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
  return validateGiftRecord(resource, userId, key)
}

export async function issueGift(config: ApiConfig, userId: string, raw: unknown, now: number, version: GiftProtocolVersion = 1): Promise<GiftRecord> {
  if (!object(raw)) return invalidRequest()
  const { rewardKind, message, ...fields } = raw
  const ownerMessage = normalizeGiftMessage(message)
  switch (rewardKind) {
    case 'vehicle-skin':
      decodeVehicleGiftRequest(fields)
      return issueVehicleGift(config, userId, fields, now, ownerMessage)
    case 'reaction': {
      const request = decodeReactionGiftRequest(fields)
      return issueReactionGift(config, userId, request, now, ownerMessage)
    }
    case 'racer-card':
    case 'avatar': {
      const request = decodeOutfitGiftRequest({ ...fields, rewardKind })
      return issueOutfitGift(config, userId, request, now, ownerMessage)
    }
    case 'paint-can':
    case 'random-spray-can': {
      const request = decodePaintGiftRequest({ ...fields, rewardKind })
      return issuePaintGift(config, userId, request, now, ownerMessage)
    }
    case 'shop-coins':
    case 'shop-cosmetic':
      return version === 2 ? issueShopGift(config, userId, { ...fields, rewardKind }, now, ownerMessage) : invalidRequest()
    default: return invalidRequest()
  }
}

type ClaimProtocol = GiftProtocolVersion | { readonly version: GiftProtocolVersion; readonly includeLightTrails: boolean }

export async function claimGift(config: ApiConfig, userId: string, key: string, now: number, protocol: ClaimProtocol = 1): Promise<GiftRecord> {
  await requireAccountNotDeleting(config, userId)
  const { version, includeLightTrails } = typeof protocol === 'number' ? { version: protocol, includeLightTrails: true } : protocol
  const gift = await readGift(config, userId, key, version)
  if (!includeLightTrails && isLightTrailsGift(gift)) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
  switch (gift.kind) {
    case 'vehicle-gift': return claimVehicleGift(config, userId, key, now)
    case 'outfit-gift': return claimOutfitGift(config, userId, key, now)
    case 'reaction-gift': return claimReactionGift(config, userId, key, now)
    case 'paint-gift': return claimPaintGift(config, userId, key, now)
    case 'shop-gift': return claimShopGift(config, userId, key, now)
  }
}

export async function revokeGift(config: ApiConfig, userId: string, key: string, now: number, version: GiftProtocolVersion = 1): Promise<GiftRecord> {
  await requireAccountNotDeleting(config, userId)
  const gift = await readGift(config, userId, key, version)
  switch (gift.kind) {
    case 'vehicle-gift': return revokeVehicleGift(config, userId, key, now)
    case 'outfit-gift': return revokeOutfitGift(config, userId, key, now)
    case 'reaction-gift': return revokeReactionGift(config, userId, key, now)
    case 'paint-gift': return revokePaintGift(config, userId, key, now)
    case 'shop-gift': return revokeShopGift(config, userId, key, now)
  }
}
