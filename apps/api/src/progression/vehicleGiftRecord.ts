import { VEHICLE_SKINS, type VehicleSkinId } from '../../../../src/domain/progression/vehicleSkins.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

import { isGiftKey, isGiftEvidenceDigest, validGiftWindow, validGiftIssuance, type GiftReceipt } from './giftReceipt.js'

const REQUEST_FIELDS = 3
export interface VehicleGiftRequest {
  readonly key: string
  readonly skinId: VehicleSkinId
  readonly releaseWeek: number
}
export interface VehicleGiftRecord extends GiftReceipt {
  readonly kind: 'vehicle-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly skinId: VehicleSkinId
  readonly releaseWeek: number
  readonly releaseRevision: string
}
export type StoredVehicleGift = VehicleGiftRecord & { readonly _etag: string }

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function isSkinId(value: unknown): value is VehicleSkinId {
  return typeof value === 'string' && Object.hasOwn(VEHICLE_SKINS, value)
}
export function vehicleGiftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:vehicle:${key}`
}
export function decodeVehicleGiftRequest(value: unknown): VehicleGiftRequest {
  if (!object(value) || Object.keys(value).length !== REQUEST_FIELDS || !isGiftKey(value.key) ||
      !isSkinId(value.skinId) || !isWeeklyCupId(value.releaseWeek))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vehicle gift request.')
  return { key: value.key, skinId: value.skinId, releaseWeek: value.releaseWeek }
}
export function validateVehicleGift(row: StoredVehicleGift, userId: string, key: string): StoredVehicleGift {
  if (row.id !== vehicleGiftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'vehicle-gift' || row.schemaVersion !== 1 || row.ttl !== -1 || typeof row._etag !== 'string' || !row._etag ||
      !isSkinId(row.skinId) || !isWeeklyCupId(row.releaseWeek) || !isGiftEvidenceDigest(row.releaseRevision) || !validGiftWindow(row))
    throw new Error('Invalid stored vehicle gift.')
  return row
}
export function createVehicleGift(userId: string, request: VehicleGiftRequest, releaseRevision: string, now: number): VehicleGiftRecord {
  if (!validGiftIssuance(now, releaseRevision)) throw new Error('Invalid gift release evidence.')
  return { id: vehicleGiftId(request.key), userId, kind: 'vehicle-gift', schemaVersion: 1, ttl: -1,
    ...request, releaseRevision, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued' }
}
