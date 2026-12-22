import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { decodeShopReceipt } from '../../../../src/domain/progression/shopCommand.js'

export function shopOperationRecordId(operationId: string): string {
  return `shop:${operationId}`
}

/** Validate one immutable Shop operation without relying on a projected wallet. */
export function decodeShopOperationRecord(value: unknown) {
  if (!value || typeof value !== 'object' || !('kind' in value && 'schemaVersion' in value &&
      'userId' in value && 'id' in value && 'receipt' in value)) return undefined
  const { kind, schemaVersion, userId, id } = value
  if (kind !== 'shop-operation' || schemaVersion !== 1 || typeof userId !== 'string' || !isPlayerId(userId)) return undefined
  const receipt = decodeShopReceipt(value.receipt)
  if (!receipt) return undefined
  const expectedId = shopOperationRecordId(receipt.operationId)
  if (id !== expectedId) return undefined
  return { id: expectedId, userId, receipt }
}
