import { isShopCoinGiftQuantity, type ShopGiftReward } from '../../../../src/domain/progression/gifting.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { isShopKey, sameShopKey } from '../../../../src/domain/progression/shopCatalog.js'
import { isShopAmount, resolveOffer } from '../../../../src/domain/progression/shopOffers.js'
import { emptyShopWallet, ownsShopItem, type ShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { readShopConfig } from '../admin/shopConfig.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { giftId, isGiftKey, isGiftTimestamp, validGiftWindow, type GiftReceipt } from './giftReceipt.js'
import { giftTransactionStore, progressGuard } from './giftTransactionStore.js'

type ShopGiftRequest = { readonly key: string } & ShopGiftReward
type CoinGift = Extract<ShopGiftReward, { rewardKind: 'shop-coins' }> & { readonly walletRevision?: number }
type CosmeticGift = Extract<ShopGiftReward, { rewardKind: 'shop-cosmetic' }> & { readonly offerRevision: number }

export type ShopGiftRecord = GiftReceipt & {
  readonly kind: 'shop-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
} & (CoinGift | CosmeticGift)
export type StoredShopGift = ShopGiftRecord & { readonly _etag: string }

function decodeShopGiftRequest(raw: unknown): ShopGiftRequest {
  if (raw && typeof raw === 'object' && Object.keys(raw).length === 3 &&
      'key' in raw && isGiftKey(raw.key) && 'rewardKind' in raw) {
    const { key, rewardKind } = raw
    if (rewardKind === 'shop-coins' && 'quantity' in raw && isShopCoinGiftQuantity(raw.quantity))
      return { key, rewardKind, quantity: raw.quantity }
    if (rewardKind === 'shop-cosmetic' && 'shopKey' in raw && isShopKey(raw.shopKey))
      return { key, rewardKind, shopKey: { car: raw.shopKey.car, item: raw.shopKey.item } }
  }
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Shop gift request.')
}

function validWalletRevision(row: GiftReceipt & CoinGift): boolean {
  const { walletRevision } = row
  return walletRevision === undefined || (row.status === 'claimed' && isShopAmount(walletRevision) && walletRevision > 1)
}

function validReward(row: ShopGiftRecord): boolean {
  if (row.rewardKind === 'shop-coins')
    return isShopCoinGiftQuantity(row.quantity) && row.status !== 'already-owned' && validWalletRevision(row)
  return row.rewardKind === 'shop-cosmetic' && isShopKey(row.shopKey) && isShopAmount(row.offerRevision) &&
    !('walletRevision' in row)
}

export function validateShopGift(row: StoredShopGift, userId: string, key: string): StoredShopGift {
  if (row.id !== giftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'shop-gift' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      typeof row._etag !== 'string' || !row._etag || !validGiftWindow(row) || !validReward(row))
    throw new Error('Invalid stored Shop gift.')
  return row
}

async function authorize(config: ApiConfig, userId: string, request: ShopGiftRequest, now: number): Promise<ShopGiftRecord> {
  if (!isGiftTimestamp(now) || !isGiftTimestamp(now + INBOX_RETENTION_MS))
    throw new Error('Invalid gift issuance time.')
  const base = { id: giftId(request.key), userId, kind: 'shop-gift', schemaVersion: 1,
    ttl: -1, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued' } as const
  if (request.rewardKind === 'shop-coins') return { ...base, ...request }
  const offer = resolveOffer(await readShopConfig(config), request.shopKey, now)
  if (!offer) throw new HttpError(HTTP_STATUS.conflict, 'This Shop cosmetic is currently unavailable.')
  return { ...base, ...request, offerRevision: offer.revision }
}

function matches(saved: ShopGiftRecord, request: ShopGiftRequest): boolean {
  if (request.rewardKind === 'shop-coins') return saved.rewardKind === request.rewardKind && saved.quantity === request.quantity
  return saved.rewardKind === request.rewardKind && sameShopKey(saved.shopKey, request.shopKey)
}

function grant(wallet: ShopWallet, gift: ShopGiftRecord): ShopWallet {
  if (gift.rewardKind === 'shop-cosmetic') return { ...wallet, owned: [...wallet.owned, gift.shopKey] }
  const coins = wallet.coins + gift.quantity
  if (!Number.isSafeInteger(coins)) throw new HttpError(HTTP_STATUS.conflict, 'Shop wallet limit reached.')
  return { ...wallet, coins }
}

function owns(wallet: ShopWallet, gift: ShopGiftRecord): boolean {
  return gift.rewardKind === 'shop-cosmetic' && ownsShopItem(wallet, gift.shopKey)
}

const store = giftTransactionStore<ShopGiftRequest, ShopGiftRecord>({
  kind: 'shop-gift',
  decode: decodeShopGiftRequest,
  validate: validateShopGift,
  authorize,
  matches,
  owns: (current, gift) => owns(current.shop ?? emptyShopWallet(), gift),
  async planClaim(_config, current, gift) {
    const wallet = current.shop ?? emptyShopWallet()
    if (owns(wallet, gift)) return { status: 'already-owned', operations: [progressGuard(current, [])] }
    if (current.revision === Number.MAX_SAFE_INTEGER) throw new HttpError(HTTP_STATUS.conflict, 'Inventory revision limit reached.')
    const next = grant(wallet, gift)
    return { status: 'claimed', operations: [progressGuard(current, [{ op: 'set', path: '/shop', value: next }])],
      ...(gift.rewardKind === 'shop-coins' ? { walletRevision: current.revision + 1 } : {}) }
  },
})

export const issueShopGift = store.issue
export const claimShopGift = store.claim
export const revokeShopGift = store.revoke
