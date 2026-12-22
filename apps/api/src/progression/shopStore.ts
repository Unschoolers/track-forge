import { applyShopCommand, decodeShopCommand, decodeShopReceipt, sameShopCommand, type ShopCommand, type ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { isShopOperationId } from '../../../../src/domain/progression/shopOperationId.js'
import { DEFAULT_SHOP_CONFIG } from '../../../../src/domain/progression/shopOffers.js'
import { emptyShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { readShopConfig } from '../admin/shopConfig.js'
import { guestActivityFence } from '../auth/guestActivityFence.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { commitShopProgress, readProgress, shopOperationRecordId, type StoredProgress } from './repository.js'

const MAX_COMMIT_ATTEMPTS = 5

async function shopProgress(config: ApiConfig, playerId: string): Promise<StoredProgress | null> {
  const current = await readProgress(config, playerId)
  if (current?.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
  return current
}

async function readReceipt(config: ApiConfig, playerId: string, operationId: string): Promise<ShopReceipt | null> {
  const id = shopOperationRecordId(operationId)
  const item = cosmosContainer(config, 'players').item(id, playerId)
  try {
    const { resource } = await withCosmosRetry(() => item.read<{ id: string; userId: string; kind: string; schemaVersion: number; receipt: unknown }>())
    if (!resource) return null
    const receipt = decodeShopReceipt(resource.receipt)
    if (!receipt || receipt.operationId !== operationId || resource.id !== id || resource.userId !== playerId ||
        resource.kind !== 'shop-operation' || resource.schemaVersion !== 1) throw new Error('Invalid stored shop receipt.')
    return receipt
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

export async function readShopOperation(config: ApiConfig, playerId: string, operationId: string): Promise<ShopReceipt | null> {
  if (!isShopOperationId(operationId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid shop operation ID.')
  if (!await shopProgress(config, playerId)) return null
  await guestActivityFence(config, playerId)
  return readReceipt(config, playerId, operationId)
}

async function recoverReceipt(config: ApiConfig, current: StoredProgress, command: ShopCommand): Promise<ShopReceipt | null> {
  const receipt = await readReceipt(config, current.userId, command.operationId)
  if (!receipt) return null
  if (!sameShopCommand(receipt.command, command))
    throw new HttpError(HTTP_STATUS.conflict, 'This shop operation ID already belongs to a different request.')
  await guestActivityFence(config, current.userId)
  return receipt
}

export async function commitShopOperation(config: ApiConfig, playerId: string, raw: unknown, now?: number): Promise<ShopReceipt> {
  const command = decodeShopCommand(raw)
  if (!command) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid shop operation.')
  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
    const current = await shopProgress(config, playerId)
    if (!current) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
    const saved = await recoverReceipt(config, current, command)
    if (saved) return saved
    const terms = command.kind === 'equip' ? DEFAULT_SHOP_CONFIG : await readShopConfig(config)
    const result = applyShopCommand({ ledger: current.ledger, wallet: current.shop ?? emptyShopWallet(),
      revision: current.revision, command, config: terms, now: now ?? Date.now() })
    if (!result.ok) throw new HttpError(HTTP_STATUS.conflict, 'These shop terms or choices have changed. Refresh and confirm again.')
    if (await commitShopProgress(config, current, result)) return result.receipt
  }
  const latest = await shopProgress(config, playerId)
  const saved = latest && await recoverReceipt(config, latest, command)
  if (saved) return saved
  throw new HttpError(HTTP_STATUS.conflict, 'Your inventory changed. Refresh and confirm again.')
}
