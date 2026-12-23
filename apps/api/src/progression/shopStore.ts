import { applyShopCommand, decodeShopCommand, sameShopCommand, type ShopCommand, type ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { isShopOperationId } from '../../../../src/domain/progression/shopOperationId.js'
import { DEFAULT_SHOP_CONFIG } from '../../../../src/domain/progression/shopOffers.js'
import { emptyShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { readCheckoutConfig } from '../admin/shopConfig.js'
import { guestActivityFence } from '../auth/guestActivityFence.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { commitShopProgress, readProgress, type StoredProgress } from './repository.js'
import { decodeShopOperationRecord, shopOperationRecordId } from './shopReceiptRecord.js'

const MAX_COMMIT_ATTEMPTS = 5

type ReceiptRead = 'cached' | 'current'
type StoredShopOperation = { id: string; userId: string; kind: string; schemaVersion: number; receipt: unknown }

async function shopProgress(config: ApiConfig, playerId: string): Promise<StoredProgress | null> {
  const current = await readProgress(config, playerId)
  if (current?.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
  return current
}

async function readReceipt(config: ApiConfig, playerId: string, operationId: string, read: ReceiptRead): Promise<ShopReceipt | null> {
  const id = shopOperationRecordId(operationId)
  const players = cosmosContainer(config, 'players')
  try {
    const { resource } = read === 'current'
      ? await readCurrentPartitionItem<StoredShopOperation>(players, 'userId', playerId, id)
      : await withCosmosRetry(() => players.item(id, playerId).read<StoredShopOperation>())
    if (!resource) return null
    const stored = decodeShopOperationRecord(resource)
    if (!stored || stored.id !== id || stored.userId !== playerId) throw new Error('Invalid stored shop receipt.')
    return stored.receipt
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

export async function readShopOperation(config: ApiConfig, playerId: string, operationId: string, expanded = true): Promise<ShopReceipt | null> {
  if (!isShopOperationId(operationId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid shop operation ID.')
  const current = await shopProgress(config, playerId)
  const receipt = await readReceipt(config, playerId, operationId, 'current')
  if (!receipt) return null
  if (!current) throw new Error('Shop progress unavailable for stored receipt.')
  if (!supportedShopCommand(receipt.command, expanded))
    throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update the game to recover this shop operation.')
  await guestActivityFence(config, playerId)
  return receipt
}

async function recoverReceipt(config: ApiConfig, current: StoredProgress, command: ShopCommand, read: ReceiptRead): Promise<ShopReceipt | null> {
  const receipt = await readReceipt(config, current.userId, command.operationId, read)
  if (!receipt) return null
  if (!sameShopCommand(receipt.command, command))
    throw new HttpError(HTTP_STATUS.conflict, 'This shop operation ID already belongs to a different request.')
  await guestActivityFence(config, current.userId)
  return receipt
}

async function recoverOrConflict(config: ApiConfig, current: StoredProgress, command: ShopCommand): Promise<ShopReceipt> {
  // The client can drop its pending command after a definitive conflict. Check
  // the write-region observation before concluding that no receipt committed.
  const receipt = await recoverReceipt(config, current, command, 'current')
  if (receipt) return receipt
  throw new HttpError(HTTP_STATUS.conflict, 'These shop terms or choices have changed. Refresh and confirm again.')
}

async function rejectMissingProgress(config: ApiConfig, playerId: string, operationId: string): Promise<never> {
  if (await readReceipt(config, playerId, operationId, 'current')) throw new Error('Shop progress unavailable for stored receipt.')
  throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
}

function supportedShopCommand(command: ShopCommand, expanded: boolean): boolean {
  if (expanded) return true
  if (command.kind === 'purchase') return command.key.item !== 'lightTrails'
  return command.kind !== 'equip' || command.equipment.lightTrails === undefined
}

export async function commitShopOperation(config: ApiConfig, playerId: string, raw: unknown, now?: number, expanded = true): Promise<ShopReceipt> {
  const command = decodeShopCommand(raw)
  if (!command || !supportedShopCommand(command, expanded)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid shop operation.')
  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
    const current = await shopProgress(config, playerId)
    if (!current) return rejectMissingProgress(config, playerId, command.operationId)
    if (current.revision !== command.expectedRevision) return recoverOrConflict(config, current, command)
    const saved = await recoverReceipt(config, current, command, 'cached')
    if (saved) return saved
    const terms = command.kind === 'equip' ? DEFAULT_SHOP_CONFIG : await readCheckoutConfig(config)
    const result = applyShopCommand({ ledger: current.ledger, wallet: current.shop ?? emptyShopWallet(),
      revision: current.revision, command, config: terms, now: now ?? Date.now(), preserveHiddenLightTrails: !expanded })
    if (!result.ok) return recoverOrConflict(config, current, command)
    if (await commitShopProgress(config, current, result)) return result.receipt
  }
  const latest = await shopProgress(config, playerId)
  if (latest) return recoverOrConflict(config, latest, command)
  return rejectMissingProgress(config, playerId, command.operationId)
}
