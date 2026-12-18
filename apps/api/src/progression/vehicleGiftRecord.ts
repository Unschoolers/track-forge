import { VEHICLE_SKINS, type VehicleSkinId } from '../../../../src/domain/progression/vehicleSkins.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

const giftKeyPattern = /^[a-f0-9]{32}$/
const revisionPattern = /^[a-f0-9]{64}$/
export interface VehicleGiftRequest {
  readonly key: string
  readonly skinId: VehicleSkinId
  readonly releaseWeek: number
}
export interface VehicleGiftRecord {
  readonly id: string
  readonly userId: string
  readonly kind: 'vehicle-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly key: string
  readonly skinId: VehicleSkinId
  readonly releaseWeek: number
  readonly releaseRevision: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly status: 'issued' | 'claimed' | 'already-owned'
  readonly claimedAt?: number
}
export type StoredVehicleGift = VehicleGiftRecord & { readonly _etag: string }

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function isGiftKey(value: unknown): value is string {
  return typeof value === 'string' && giftKeyPattern.test(value)
}
function isSkinId(value: unknown): value is VehicleSkinId {
  return typeof value === 'string' && Object.hasOwn(VEHICLE_SKINS, value)
}
export function vehicleGiftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:vehicle:${key}`
}
export function decodeVehicleGiftRequest(value: unknown): VehicleGiftRequest {
  if (!object(value) || Object.keys(value).length !== 3 || !isGiftKey(value.key) ||
      !isSkinId(value.skinId) || !isWeeklyCupId(value.releaseWeek))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vehicle gift request.')
  return { key: value.key, skinId: value.skinId, releaseWeek: value.releaseWeek }
}
function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function validClaim(row: StoredVehicleGift): boolean {
  if (row.status === 'issued') return row.claimedAt === undefined
  return (row.status === 'claimed' || row.status === 'already-owned') && validTime(row.claimedAt) &&
    row.claimedAt >= row.issuedAt && row.claimedAt < row.expiresAt
}
export function validateVehicleGift(row: StoredVehicleGift, userId: string, key: string): StoredVehicleGift {
  if (row.id !== vehicleGiftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'vehicle-gift' || row.schemaVersion !== 1 || row.ttl !== -1 || typeof row._etag !== 'string' || !row._etag ||
      !isSkinId(row.skinId) || !isWeeklyCupId(row.releaseWeek) || typeof row.releaseRevision !== 'string' || !revisionPattern.test(row.releaseRevision) ||
      !validTime(row.issuedAt) || row.expiresAt !== row.issuedAt + INBOX_RETENTION_MS || !validClaim(row))
    throw new Error('Invalid stored vehicle gift.')
  return row
}
export function createVehicleGift(userId: string, request: VehicleGiftRequest, releaseRevision: string, now: number): VehicleGiftRecord {
  if (!validTime(now) || !validTime(now + INBOX_RETENTION_MS) || !revisionPattern.test(releaseRevision)) throw new Error('Invalid gift release evidence.')
  return { id: vehicleGiftId(request.key), userId, kind: 'vehicle-gift', schemaVersion: 1, ttl: -1,
    ...request, releaseRevision, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued' }
}
