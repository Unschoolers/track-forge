import { PAINT_IDS } from '../../../../src/domain/progression/carPaint.js'
import { isGiftKey } from '../../../../src/domain/progression/gifting.js'
import { decodePaintTransaction, type PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { sameShopCommand, type ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { isShopAmount, isShopUtcInstant } from '../../../../src/domain/progression/shopOffers.js'
import { validateShopGift, type StoredShopGift } from './shopGiftStore.js'
import { decodeShopOperationRecord } from './shopReceiptRecord.js'

const BILLING_RECEIPT_ID = /^billing:(stripe|play):[0-9a-f]{64}$/

export interface ShopReconciliationInput {
  readonly owner: string
  readonly balance: number
  readonly revision: number
  readonly paintSequence: number
  readonly rows: readonly unknown[]
  readonly complete: boolean
}

function ownerRecord(value: unknown, userId: string): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && 'userId' in value && value.userId === userId)
}

function duplicateReceipt(left: ShopReceipt, right: ShopReceipt): boolean {
  return sameShopCommand(left.command, right.command) && left.credited === right.credited && left.spent === right.spent &&
    left.balance === right.balance && left.timestamp === right.timestamp
}

function indexOperation(operations: Map<string, ShopReceipt>, row: Record<string, unknown>, revision: number): void {
  const saved = decodeShopOperationRecord(row)
  if (!saved) throw new Error('Invalid Shop wallet operation.')
  const { receipt, id } = saved
  if (receipt.command.expectedRevision >= revision) return
  const prior = operations.get(id)
  if (prior && !duplicateReceipt(prior, receipt)) throw new Error('Conflicting Shop wallet operation.')
  operations.set(id, receipt)
}

function indexDebit(debits: Map<string, PaintTransaction>, row: Record<string, unknown>, sequence: number): void {
  const debit = decodePaintTransaction(row)
  if (debit?.type !== 'shop-sale') throw new Error('Invalid Shop wallet paint debit.')
  if (debit.sequence > sequence) return
  const prior = debits.get(debit.sourceId)
  if (prior && JSON.stringify(prior) !== JSON.stringify(debit)) throw new Error('Conflicting Shop paint debit.')
  debits.set(debit.sourceId, debit)
}

type StoredCoinGift = Extract<StoredShopGift, { rewardKind: 'shop-coins' }>

function indexCoinGift(gifts: Map<string, StoredCoinGift>, row: Record<string, unknown>, revision: number): void {
  if (typeof row.userId !== 'string' || !isGiftKey(row.key)) throw new Error('Invalid Shop coin gift identity.')
  const gift = validateShopGift(row as unknown as StoredShopGift, row.userId, row.key)
  if (gift.rewardKind !== 'shop-coins' || gift.status !== 'claimed') return
  if (gift.walletRevision !== undefined && gift.walletRevision > revision) return
  const existing = gifts.get(gift.id)
  if (existing && (existing.quantity !== gift.quantity || existing.walletRevision !== gift.walletRevision ||
      existing.claimedAt !== gift.claimedAt)) throw new Error('Conflicting Shop coin gift.')
  gifts.set(gift.id, gift)
}

interface CoinPurchase {
  readonly id: string
  readonly productId: string
  readonly grantedAt: number
  readonly walletRevision: number
  readonly coins: number
}

function isBillingReceiptId(id: unknown, provider: unknown): id is string {
  if (typeof id !== 'string') return false
  const match = BILLING_RECEIPT_ID.exec(id)
  return match !== null && match[1] === provider
}

function decodeCoinPurchase(row: Record<string, unknown>): CoinPurchase | undefined {
  const { id, provider, schemaVersion, productId, grantedAt, walletRevision, coins } = row
  if (coins === undefined && walletRevision === undefined) return undefined
  if (schemaVersion !== 1 || !isBillingReceiptId(id, provider) || typeof productId !== 'string' || !productId.trim()
      || !isShopUtcInstant(grantedAt)
      || !isShopAmount(walletRevision) || walletRevision === 1 || !isShopAmount(coins)) {
    throw new Error('Invalid Shop coin purchase receipt.')
  }
  return { id, productId, grantedAt, walletRevision, coins }
}

function indexCoinPurchase(purchases: Map<string, CoinPurchase>, row: Record<string, unknown>): void {
  const receipt = decodeCoinPurchase(row)
  if (!receipt) return
  const prior = purchases.get(receipt.id)
  if (prior && (prior.coins !== receipt.coins || prior.walletRevision !== receipt.walletRevision
      || prior.productId !== receipt.productId || prior.grantedAt !== receipt.grantedAt)) {
    throw new Error('Conflicting Shop coin purchase receipt.')
  }
  purchases.set(receipt.id, receipt)
}

function indexRows({ owner, revision, rows, paintSequence }: ShopReconciliationInput) {
  const operations = new Map<string, ShopReceipt>()
  const debits = new Map<string, PaintTransaction>()
  const gifts = new Map<string, StoredCoinGift>()
  const purchases = new Map<string, CoinPurchase>()
  for (const row of rows) {
    if (!ownerRecord(row, owner)) throw new Error('Unexpected Shop wallet owner.')
    if (row.isTest === true) continue
    if (row.kind === 'shop-operation') indexOperation(operations, row, revision)
    else if (row.kind === 'shop-gift') indexCoinGift(gifts, row, revision)
    else if (row.kind === 'billing-receipt') indexCoinPurchase(purchases, row)
    else indexDebit(debits, row, paintSequence)
  }
  return { operations, debits, gifts, purchases: [...purchases.values()].filter(row => row.walletRevision <= revision) }
}

function receiptMatchesDebit(receipt: ShopReceipt, debit: PaintTransaction): boolean {
  const { command, credited, timestamp } = receipt
  if (command.kind === 'equip' || debit.shopSale?.rate !== command.rate || debit.shopSale.credited !== credited ||
      debit.timestamp !== timestamp) return false
  const expected = new Map(command.lines.map(({ color, count }) => [color, -count]))
  return PAINT_IDS.every(color => (debit.delta[color] ?? 0) === (expected.get(color) ?? 0))
}

function checkDebits(operations: ReadonlyMap<string, ShopReceipt>, debits: ReadonlyMap<string, PaintTransaction>) {
  const matched = new Set<string>()
  let missing = 0
  let mismatched = 0
  for (const [id, receipt] of operations) {
    const debit = debits.get(id)
    if (debit) matched.add(id)
    if (!receipt.credited && debit) mismatched++
    if (!receipt.credited) continue
    if (!debit) missing++
    else if (!receiptMatchesDebit(receipt, debit)) mismatched++
  }
  return { matchedDebits: matched.size - mismatched, missingDebits: missing, mismatchedDebits: mismatched,
    orphanDebits: debits.size - matched.size }
}

type WalletMovement =
  | { readonly kind: 'operation'; readonly revision: number; readonly receipt: ShopReceipt }
  | { readonly kind: 'credit'; readonly revision: number; readonly quantity: number }

function orderedMovements(receipts: Iterable<ShopReceipt>, gifts: Iterable<StoredCoinGift>, purchases: Iterable<CoinPurchase>): WalletMovement[] {
  const movements: WalletMovement[] = []
  for (const receipt of receipts) movements.push({ kind: 'operation', revision: receipt.command.expectedRevision, receipt })
  for (const gift of gifts) {
    if (gift.walletRevision !== undefined)
      movements.push({ kind: 'credit', revision: gift.walletRevision - 1, quantity: gift.quantity })
  }
  for (const purchase of purchases) movements.push({ kind: 'credit', revision: purchase.walletRevision - 1, quantity: purchase.coins })
  return movements.sort((left, right) => left.revision - right.revision)
}

function summarizeReceipts(movements: readonly WalletMovement[]) {
  let coinsEarned = 0
  let grossSpend = 0
  let balance = 0
  let balanceDiscontinuities = 0
  let previousRevision = -1
  for (const movement of movements) {
    if (movement.revision === previousRevision) throw new Error('Multiple Shop mutations share a wallet revision.')
    previousRevision = movement.revision
    if (movement.kind === 'credit') {
      balance += movement.quantity
      if (!Number.isSafeInteger(balance)) throw new Error('Shop wallet reconciliation exceeds the safe coin range.')
      continue
    }
    const { receipt } = movement
    const before = receipt.balance - receipt.credited + receipt.spent
    if (before !== balance) balanceDiscontinuities++
    balance = receipt.balance
    coinsEarned += receipt.credited
    grossSpend += receipt.spent
    if (!Number.isSafeInteger(coinsEarned) || !Number.isSafeInteger(grossSpend))
      throw new Error('Shop wallet reconciliation exceeds the safe coin range.')
  }
  return { coinsEarned, grossSpend, balanceDiscontinuities }
}

/**
 * Reconcile recorded operations, linked paint debits and committed coin credits.
 * Older gifts record the credit without the wallet revision needed to order it.
 */
export function reconcileShopWallet(input: ShopReconciliationInput) {
  const { operations, debits, gifts, purchases } = indexRows(input)
  const coinGifts = [...gifts.values()]
  const coinsGifted = coinGifts.reduce((total, gift) => total + gift.quantity, 0)
  const coinsPurchased = purchases.reduce((total, receipt) => total + receipt.coins, 0)
  const summary = summarizeReceipts(orderedMovements(operations.values(), coinGifts, purchases))
  const links = checkDebits(operations, debits)
  const reconstructed = summary.coinsEarned - summary.grossSpend + coinsGifted + coinsPurchased
  if (![coinsGifted, coinsPurchased, reconstructed].every(Number.isSafeInteger))
    throw new Error('Shop wallet reconciliation exceeds the safe coin range.')
  const orderKnown = coinGifts.every(gift => gift.walletRevision !== undefined)
  const difference = input.balance - reconstructed
  return {
    complete: input.complete, observedBalance: input.balance, openingCoins: 0, operations: operations.size,
    ...summary, ...links, coinsGifted, coinGiftReceipts: gifts.size, coinsPurchased, coinPurchaseReceipts: purchases.length,
    recordedPaidBalance: input.complete ? reconstructed : null,
    balanceDiscontinuities: input.complete && orderKnown ? summary.balanceDiscontinuities : null,
    missingDebits: input.complete ? links.missingDebits : null,
    orphanDebits: input.complete ? links.orphanDebits : null,
    unattributedCoins: input.complete && Number.isSafeInteger(difference) ? difference : null,
    coverage: 'recorded-shop-operations-and-coin-gifts' as const,
  }
}

