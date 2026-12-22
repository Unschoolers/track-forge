import type { GiftIssueCommand, GiftView } from '@/domain/progression/giftWire'
import { isGiftKey, isShopCoinGiftQuantity, isShopGiftKind, MAX_GIFT_MESSAGE_LENGTH } from '@/domain/progression/gifting'
import { isShopKey, sameShopKey } from '@/domain/progression/shopCatalog'

export type PendingShopGift = Extract<GiftIssueCommand, { rewardKind: 'shop-coins' | 'shop-cosmetic' }>

const PREFIX = 'trackforge-admin-shop-gift-v1'
const RECIPIENT_BINDING = /^[a-f0-9]{64}$/

export function verifiedGiftBinding(binding: string): boolean {
  return RECIPIENT_BINDING.test(binding)
}

export function isPendingShopGift(command: GiftIssueCommand | undefined): command is PendingShopGift {
  return isShopGiftKind(command?.rewardKind)
}

function giftMessage(message: unknown): message is string | undefined {
  return message === undefined || (typeof message === 'string' && message.length > 0 &&
    message.length <= MAX_GIFT_MESSAGE_LENGTH && message === message.trim())
}

function decodePending(value: unknown): PendingShopGift | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const entry = value as Record<string, unknown>
  const { key, message, rewardKind, quantity, shopKey } = entry
  if (!isGiftKey(key) || !giftMessage(message)) return
  const base = { key, ...(message === undefined ? {} : { message }) }
  if (rewardKind === 'shop-coins' && isShopCoinGiftQuantity(quantity)) return { ...base, rewardKind, quantity }
  if (rewardKind === 'shop-cosmetic' && isShopKey(shopKey)) return { ...base, rewardKind, shopKey: { car: shopKey.car, item: shopKey.item } }
}

export function matchesPendingGift(command: PendingShopGift, result: PendingShopGift | GiftView): boolean {
  if (command.key !== result.key || command.message !== result.message) return false
  return command.rewardKind === 'shop-coins'
    ? result.rewardKind === 'shop-coins' && command.quantity === result.quantity
    : result.rewardKind === 'shop-cosmetic' && sameShopKey(command.shopKey, result.shopKey)
}

/** The current authenticated lookup supplies the binding. Only its digest keys the tab-local command. */
export async function openShopGiftJournal(binding: string): Promise<ShopGiftJournal> {
  if (!verifiedGiftBinding(binding)) throw new Error('Look up the player again before sending a Shop gift.')
  const bytes = new TextEncoder().encode(`${PREFIX}:${binding}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return new ShopGiftJournal(window.sessionStorage, `${PREFIX}:${fingerprint}`)
}

export class ShopGiftJournal {
  constructor(private readonly storage: Storage, private readonly entryKey: string) {}

  pending(): PendingShopGift | undefined {
    const raw = this.storage.getItem(this.entryKey)
    if (raw === null) return
    let value: unknown
    try { value = JSON.parse(raw) }
    catch (error) { throw new Error('The pending Shop gift could not be verified.', { cause: error }) }
    const command = decodePending(value)
    if (!command) throw new Error('The pending Shop gift could not be verified.')
    return command
  }

  remember(command: PendingShopGift): void {
    const safe = decodePending(command)
    if (!safe) throw new Error('Invalid Shop gift review.')
    const existing = this.pending()
    if (existing && !matchesPendingGift(safe, existing))
      throw new Error('A Shop gift is already pending. Look up this player again to review it.')
    this.storage.setItem(this.entryKey, JSON.stringify(safe))
  }

  forget(command: PendingShopGift): void {
    const existing = this.pending()
    if (existing && matchesPendingGift(command, existing)) this.storage.removeItem(this.entryKey)
  }
}
