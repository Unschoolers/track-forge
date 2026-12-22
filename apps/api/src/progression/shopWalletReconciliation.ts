import { PAINT_IDS } from '../../../../src/domain/progression/carPaint.js'
import { decodePaintTransaction, type PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { sameShopCommand, type ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { decodeShopOperationRecord } from './shopReceiptRecord.js'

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

function indexRows({ owner, revision, rows, paintSequence }: ShopReconciliationInput) {
  const operations = new Map<string, ShopReceipt>()
  const debits = new Map<string, PaintTransaction>()
  for (const row of rows) {
    if (!ownerRecord(row, owner)) throw new Error('Unexpected Shop wallet owner.')
    if (row.isTest === true) continue
    if (row.kind === 'shop-operation') indexOperation(operations, row, revision)
    else indexDebit(debits, row, paintSequence)
  }
  return { operations, debits }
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

function summarizeReceipts(receipts: Iterable<ShopReceipt>) {
  let coinsEarned = 0
  let grossSpend = 0
  let balance = 0
  let balanceDiscontinuities = 0
  const sorted = [...receipts].sort((left, right) => left.command.expectedRevision - right.command.expectedRevision)
  const revisions = new Set<number>()
  for (const receipt of sorted) {
    const revision = receipt.command.expectedRevision
    const before = receipt.balance + receipt.spent - receipt.credited
    if (revisions.has(revision)) throw new Error('Multiple Shop operations share a wallet revision.')
    revisions.add(revision)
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
 * Reconcile recorded operations with exact linked paint debits. Shop wallets
 * start at zero. Credits from sources outside this projection remain unattributed.
 */
export function reconcileShopWallet(input: ShopReconciliationInput) {
  const { operations, debits } = indexRows(input)
  const summary = summarizeReceipts(operations.values())
  const links = checkDebits(operations, debits)
  const reconstructed = summary.coinsEarned - summary.grossSpend
  const difference = input.balance - reconstructed
  return {
    complete: input.complete, observedBalance: input.balance, openingCoins: 0, operations: operations.size,
    ...summary, ...links, recordedPaidBalance: input.complete ? reconstructed : null,
    balanceDiscontinuities: input.complete ? summary.balanceDiscontinuities : null,
    missingDebits: input.complete ? links.missingDebits : null,
    orphanDebits: input.complete ? links.orphanDebits : null,
    unattributedCoins: input.complete && Number.isSafeInteger(difference) ? difference : null,
    coverage: 'recorded-shop-operations' as const,
  }
}

