import { randomInt } from 'node:crypto'
import { addRandomCans, createPaintInventory, featuredPaintCar, isPaintColor, PAINT_IDS, type PaintColor } from '../../../../src/domain/progression/carPaint.js'
import { paintDelta, type PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isGiftKey, isGiftTimestamp, validGiftWindow, type GiftReceipt } from './giftReceipt.js'

export const MAX_PAINT_GIFT_QUANTITY = 100
type PaintSelection = PaintTransaction['delta']
export type PaintGiftRequest =
  | { readonly key: string; readonly rewardKind: 'paint-can'; readonly color: PaintColor; readonly quantity: number }
  | { readonly key: string; readonly rewardKind: 'random-spray-can'; readonly quantity: number }

export type PaintGiftRecord = GiftReceipt & PaintGiftRequest & {
  readonly kind: 'paint-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
  /** Server-selected at issuance and immutable across claims and retries. */
  readonly selection: PaintSelection
}
export type StoredPaintGift = PaintGiftRecord & { readonly _etag: string }

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_PAINT_GIFT_QUANTITY
}

export function paintGiftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:paint:${key}`
}

function parseRequest(raw: unknown): PaintGiftRequest | undefined {
  if (!object(raw) || !isGiftKey(raw.key) || !validQuantity(raw.quantity)) return
  const { key, quantity, rewardKind } = raw
  if (rewardKind === 'paint-can' && isPaintColor(raw.color))
    return { key, quantity, rewardKind, color: raw.color }
  if (rewardKind === 'random-spray-can' && raw.color === undefined) return { key, quantity, rewardKind }
}

export function decodePaintGiftRequest(raw: unknown): PaintGiftRequest {
  const request = parseRequest(raw)
  if (!request || !object(raw) || Object.keys(raw).length !== Object.keys(request).length)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint gift request.')
  return request
}

function validSelection(selection: unknown, request: PaintGiftRequest): boolean {
  if (!object(selection)) return false
  let total = 0
  for (const [color, count] of Object.entries(selection)) {
    if (!isPaintColor(color) || !validQuantity(count)) return false
    if (request.rewardKind === 'paint-can' && color !== request.color) return false
    total += count
  }
  return total === request.quantity
}

export function validatePaintGift(row: StoredPaintGift, userId: string, key: string): StoredPaintGift {
  const request = parseRequest(row)
  if (row.id !== paintGiftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'paint-gift' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      typeof row._etag !== 'string' || !row._etag || !request || !validSelection(row.selection, request) || !validGiftWindow(row))
    throw new Error('Invalid stored paint gift.')
  return row
}

export function createPaintGift(userId: string, request: PaintGiftRequest, now: number): PaintGiftRecord {
  if (!isGiftTimestamp(now) || !isGiftTimestamp(now + INBOX_RETENTION_MS) || !parseRequest(request))
    throw new Error('Invalid paint gift issuance.')
  const empty = createPaintInventory()
  const inventory = request.rewardKind === 'paint-can'
    ? { ...empty, [request.color]: request.quantity }
    : addRandomCans(empty, request.quantity, () => randomInt(2 ** 32) / 2 ** 32, featuredPaintCar(periodIds(now).weekly))
  const selection = paintDelta(empty, inventory)
  if (!validSelection(selection, request) || !PAINT_IDS.some(color => selection[color]))
    throw new Error('Invalid paint gift selection.')
  return { id: paintGiftId(request.key), userId, kind: 'paint-gift', schemaVersion: 1, ttl: -1,
    ...request, selection, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued' }
}
