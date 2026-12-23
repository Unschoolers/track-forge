import { isCarId, type CarId } from '../carId.js'
import { isPaintColor, PAINT_IDS, paintTotal } from './carPaint.js'
import type { QuestLedger } from './quests.js'
import { effectPalette } from './shopAppearance.js'
import { isShopKey, sameShopKey, SHOP_EFFECTS, type ShopKey } from './shopCatalog.js'
import { quotePurchase, quoteSale, type CanLine, type QuoteResult } from './shopEconomy.js'
import { isShopAmount, resolveOffer, type ShopConfig } from './shopOffers.js'
import { isShopOperationId } from './shopOperationId.js'
import { isShopEquipment, ownsEquipment, type ShopEquipment, type ShopWallet } from './shopWallet.js'

interface Terms {
  readonly rate: number
  readonly offerRevision: number
  readonly lines: readonly CanLine[]
}

interface Envelope {
  readonly operationId: string
  readonly expectedRevision: number
}

export type ShopCommand = Envelope & (
  | (Terms & { readonly kind: 'sale' })
  | (Terms & { readonly kind: 'purchase'; readonly price: number; readonly key: ShopKey })
  | { readonly kind: 'equip'; readonly car: CarId; readonly equipment: ShopEquipment }
)

export interface ShopReceipt {
  readonly operationId: string
  readonly command: ShopCommand
  readonly timestamp: number
  readonly credited: number
  readonly spent: number
  readonly balance: number
}

interface ShopInput {
  readonly ledger: QuestLedger
  readonly wallet: ShopWallet
  readonly revision: number
  readonly config: ShopConfig
  readonly now: number
  readonly command: ShopCommand
  /** Older clients replace only the slots they can display. */
  readonly preserveHiddenLightTrails?: boolean
}

type ShopResult =
  | { readonly ok: true; readonly ledger: QuestLedger; readonly wallet: ShopWallet; readonly receipt: ShopReceipt }
  | { readonly ok: false; readonly reason: string }

function unsigned(value: unknown): value is number {
  return value === 0 || isShopAmount(value)
}

function validLine(value: unknown): value is CanLine {
  return !!value && typeof value === 'object' && Object.keys(value).length === 2 &&
    'color' in value && isPaintColor(value.color) && 'count' in value && isShopAmount(value.count)
}

function validLines(value: unknown): value is readonly CanLine[] {
  return Array.isArray(value) && value.length <= PAINT_IDS.length && value.every(validLine) &&
    new Set(value.map(line => line.color)).size === value.length
}

function decodeTerms(value: object): Terms | null {
  if (!('rate' in value && 'offerRevision' in value && 'lines' in value)) return null
  const { rate, offerRevision, lines } = value
  return isShopAmount(rate) && isShopAmount(offerRevision) && validLines(lines) ? { rate, offerRevision, lines } : null
}

export function decodeShopCommand(value: unknown): ShopCommand | null {
  if (!value || typeof value !== 'object' || !('kind' in value && 'operationId' in value && 'expectedRevision' in value)) return null
  const { kind, operationId, expectedRevision } = value
  if (!isShopOperationId(operationId) || !unsigned(expectedRevision)) return null
  const size = Object.keys(value).length
  if (kind === 'equip') {
    if (size !== 5 || !('car' in value && 'equipment' in value)) return null
    const { car, equipment } = value
    return isCarId(car) && isShopEquipment(equipment) ? { kind, operationId, expectedRevision, car, equipment } : null
  }
  return decodeTransaction(value, { operationId, expectedRevision })
}

function decodeTransaction(value: object & { kind: unknown }, envelope: Envelope): ShopCommand | null {
  const { kind } = value
  const { operationId, expectedRevision } = envelope
  const size = Object.keys(value).length
  const terms = decodeTerms(value)
  if (!terms) return null
  if (kind === 'sale') return size === 6 && terms.lines.length ? { kind, operationId, expectedRevision, ...terms } : null
  if (kind !== 'purchase' || size !== 8 || !('key' in value && 'price' in value)) return null
  const { key, price } = value
  return isShopKey(key) && isShopAmount(price) ? { kind, operationId, expectedRevision, ...terms, price, key } : null
}

function sameTerms(a: Terms, b: Terms): boolean {
  return a.rate === b.rate && a.offerRevision === b.offerRevision && a.lines.length === b.lines.length &&
    a.lines.every(({ color, count }, i) => color === b.lines[i]?.color && count === b.lines[i]?.count)
}

export function sameShopCommand(a: ShopCommand, b: ShopCommand): boolean {
  if (a.operationId !== b.operationId || a.expectedRevision !== b.expectedRevision) return false
  switch (a.kind) {
    case 'equip': return b.kind === 'equip' && a.car === b.car &&
      a.equipment.finish === b.equipment.finish && SHOP_EFFECTS.every(item => a.equipment[item] === b.equipment[item])
    case 'sale': return b.kind === 'sale' && sameTerms(a, b)
    case 'purchase': return b.kind === 'purchase' && sameShopKey(a.key, b.key) && a.price === b.price && sameTerms(a, b)
  }
}

function purchasePrice(command: ShopCommand): number {
  return command.kind === 'purchase' ? command.price : 0
}

export function decodeShopReceipt(value: unknown): ShopReceipt | null {
  if (!value || typeof value !== 'object' || !('command' in value && 'operationId' in value && 'timestamp' in value)) return null
  if (!('credited' in value && 'spent' in value && 'balance' in value)) return null
  const command = decodeShopCommand(value.command)
  const { operationId, timestamp, credited, spent, balance } = value
  if (!command || operationId !== command.operationId || !unsigned(timestamp) || !unsigned(balance)) return null
  if (!unsigned(credited) || spent !== purchasePrice(command)) return null
  const expected = command.kind === 'equip' ? 0 : command.rate * command.lines.reduce((sum, line) => sum + line.count, 0)
  if (credited !== expected || !unsigned(balance + spent) || balance + spent < credited) return null
  return { command, operationId, timestamp, credited, spent, balance }
}

function settle(input: ShopInput, ledger: QuestLedger, wallet: ShopWallet, credited: number): ShopResult {
  const { command, now } = input
  const receipt = { command, operationId: command.operationId, timestamp: now, credited, spent: purchasePrice(command), balance: wallet.coins }
  return { ok: true, wallet, ledger, receipt }
}

function quote(input: ShopInput, command: Exclude<ShopCommand, { kind: 'equip' }>): QuoteResult {
  const { config, ledger, wallet, now } = input
  const { lines, rate, offerRevision } = command
  if (config.revision !== offerRevision || rate !== config.rate) return { ok: false, reason: 'offer-changed' }
  if (command.kind === 'sale') return quoteSale({ ledger, wallet, lines, rate })
  const offer = resolveOffer(config, command.key, now)
  if (!offer || command.price !== offer.price) return { ok: false, reason: 'offer-changed' }
  return quotePurchase({ ledger, wallet, lines, offer })
}

function debitCans(ledger: QuestLedger, lines: readonly CanLine[]): QuestLedger {
  if (!lines.length) return ledger
  const inventory = { ...ledger.inventory }
  for (const { color, count } of lines) inventory[color] -= count
  return { ...ledger, inventory, balance: paintTotal(inventory) }
}

function usesEarnedColors(equipment: ShopEquipment, ledger: QuestLedger): boolean {
  const colors = effectPalette(ledger.paintGarage)
  return SHOP_EFFECTS.every(item => {
    const color = equipment[item]
    return color === undefined || colors.includes(color)
  })
}

export function applyShopCommand(input: ShopInput): ShopResult {
  const { ledger, wallet, command, revision } = input
  if (command.expectedRevision !== revision) return { ok: false, reason: 'account-changed' }
  if (command.kind === 'equip') {
    const { car, equipment } = command
    if (!ownsEquipment(wallet.owned, car, equipment)) return { ok: false, reason: 'not-owned' }
    if (!usesEarnedColors(equipment, ledger)) return { ok: false, reason: 'color-locked' }
    const lightTrails = input.preserveHiddenLightTrails ? wallet.equipped[car]?.lightTrails : undefined
    const equipped = { ...wallet.equipped, [car]: lightTrails === undefined ? equipment : { ...equipment, lightTrails } }
    return settle(input, ledger, { ...wallet, equipped }, 0)
  }
  const result = quote(input, command)
  if (!result.ok) return result
  const owned = command.kind === 'purchase' ? [...wallet.owned, command.key] : wallet.owned
  return settle(input, debitCans(ledger, result.lines), { ...wallet, owned, coins: result.balance }, result.credited)
}
