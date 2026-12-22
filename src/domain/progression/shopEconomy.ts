import { getCarPaint, PAINT_IDS, paintOwner, paintRarity, type PaintColor } from './carPaint.js'
import type { QuestLedger } from './quests.js'
import { isShopEffect } from './shopCatalog.js'
import { effectPalette } from './shopAppearance.js'
import { isShopAmount, type ShopOffer } from './shopOffers.js'
import { ownsShopItem, type ShopWallet } from './shopWallet.js'

export interface CanLine {
  readonly color: PaintColor
  readonly count: number
}

interface QuoteBase {
  readonly ledger: QuestLedger
  readonly wallet: ShopWallet
}

export interface QuoteInput extends QuoteBase {
  readonly offer: ShopOffer
  readonly lines?: readonly CanLine[]
}

interface SaleInput extends QuoteBase {
  readonly rate: number
  readonly lines: readonly CanLine[]
}

export type QuoteResult =
  | { readonly ok: true; readonly credited: number; readonly balance: number; readonly lines: readonly CanLine[] }
  | { readonly ok: false; readonly reason: string }

export function eligibleSales(ledger: QuestLedger): readonly CanLine[] {
  return PAINT_IDS.flatMap(color => {
    const car = paintOwner(color)
    const count = ledger.inventory[color]
    const eligible = paintRarity(car, color) === 'Super rare' && getCarPaint(ledger.paintGarage, car).owned.includes(color)
    return eligible && isShopAmount(count) ? [{ color, count }] : []
  }).sort((left, right) => right.count - left.count)
}

export function cansRequired(coins: number, price: number, rate: number): number {
  return Math.ceil(Math.max(0, price - coins) / rate)
}

function suggestLines(ledger: QuestLedger, required: number): CanLine[] {
  let remaining = required
  const lines: CanLine[] = []
  for (const stack of eligibleSales(ledger)) {
    if (!remaining) break
    const count = Math.min(remaining, stack.count)
    remaining -= count
    lines.push({ color: stack.color, count })
  }
  return lines
}

function checkedQuantity(ledger: QuestLedger, lines: readonly CanLine[]): number | null {
  const available = new Map(eligibleSales(ledger).map(line => [line.color, line.count]))
  let total = 0
  for (const { color, count } of lines) {
    if (!isShopAmount(count) || count > (available.get(color) ?? 0)) return null
    available.delete(color)
    total += count
    if (!Number.isSafeInteger(total)) return null
  }
  return total
}

function quoteExchange({ ledger, wallet, rate, lines }: SaleInput, price: number): QuoteResult {
  const count = checkedQuantity(ledger, lines)
  if (count === null || !isShopAmount(rate)) return { ok: false, reason: 'Select eligible spare Super Rare cans.' }
  if (price && count !== cansRequired(wallet.coins, price, rate))
    return { ok: false, reason: 'The selected cans must cover exactly the shortfall.' }
  const credited = count * rate
  const total = wallet.coins + credited
  if (!Number.isSafeInteger(wallet.coins) || wallet.coins < 0 || !Number.isSafeInteger(credited) || !Number.isSafeInteger(total))
    return { ok: false, reason: 'Invalid coin total.' }
  return { ok: true, lines, credited, balance: total - price }
}

export function quoteSale(input: SaleInput): QuoteResult {
  if (!input.lines.length) return { ok: false, reason: 'Choose at least one spare can.' }
  return quoteExchange(input, 0)
}

export function quotePurchase({ ledger, wallet, offer, lines }: QuoteInput): QuoteResult {
  if (!isShopAmount(offer.price) || !isShopAmount(offer.rate)) return { ok: false, reason: 'Offer unavailable.' }
  if (ownsShopItem(wallet, offer)) return { ok: false, reason: 'Already owned on this car.' }
  if (isShopEffect(offer.item) && !effectPalette(ledger.paintGarage).length)
    return { ok: false, reason: 'Unlock a paint color first.' }
  const needed = cansRequired(wallet.coins, offer.price, offer.rate)
  const selected = lines ?? suggestLines(ledger, needed)
  return quoteExchange({ ledger, wallet, rate: offer.rate, lines: selected }, offer.price)
}
