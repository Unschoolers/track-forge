import { expect, it } from 'vitest'
import type { ShopCommand } from '../../../../src/domain/progression/shopCommand.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { reconcileShopWallet, type ShopReconciliationInput } from '../../src/progression/shopWalletReconciliation.js'

const owner = '111'
const salesId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const purchaseId = 'e4efa79f-f837-4586-9e26-e3f83075dd28'
const sale: ShopCommand = { kind: 'sale', operationId: salesId, expectedRevision: 1, rate: 9,
  offerRevision: 1, lines: [{ color: 'gold', count: 17 }] }
const purchase: ShopCommand = { kind: 'purchase', operationId: purchaseId, expectedRevision: 5, rate: 5,
  offerRevision: 2, price: 200, key: { car: 'blue', item: 'metallic' }, lines: [{ color: 'silver', count: 4 }, { color: 'gold', count: 6 }] }

function operation(command: ShopCommand, timestamp: number, credited: number, spent: number, balance: number) {
  return { id: `shop:${command.operationId}`, kind: 'shop-operation', schemaVersion: 1, userId: owner,
    receipt: { command, timestamp, operationId: command.operationId, credited, spent, balance } }
}

function debit(operationId: string, timestamp: number, rate: number, credited: number, delta: PaintTransaction['delta']) {
  return { id: `paint:shop:${operationId}`, sourceId: `shop:${operationId}`, userId: owner,
    kind: 'paint-transaction', type: 'shop-sale', schemaVersion: 1, economyVersion: 1, sequence: timestamp + 2,
    timestamp, delta, shopSale: { rate, credited } }
}

const purchased = operation(purchase, 2, 50, 200, 3)
const sold = operation(sale, 1, 153, 0, 153)
const saleDebit = debit(salesId, 1, 9, 153, { gold: -17 })
const purchaseDebit = debit(purchaseId, 2, 5, 50, { silver: -4, gold: -6 })
const base: ShopReconciliationInput = {
  owner, balance: 3, revision: 6, paintSequence: 4, complete: true,
  rows: [purchased, purchaseDebit, sold, saleDebit, purchased, purchaseDebit],
}

it('reconstructs a 3-coin wallet from both conversions and a purchase while deduplicating operation IDs', () => {
  expect(reconcileShopWallet(base)).toMatchObject({
    complete: true, observedBalance: 3, openingCoins: 0, operations: 2, coinsEarned: 203, grossSpend: 200,
    recordedPaidBalance: 3, unattributedCoins: 0, balanceDiscontinuities: 0, matchedDebits: 2,
    missingDebits: 0, mismatchedDebits: 0, orphanDebits: 0,
  })
})

it('detects a different debit with the same can count and preserves unexplained balance changes', () => {
  const shifted = debit(purchaseId, 2, 5, 50, { silver: -5, gold: -5 })
  expect(reconcileShopWallet({ ...base, balance: 10, rows: [purchased, shifted, sold] })).toMatchObject({
    recordedPaidBalance: 3, unattributedCoins: 7, mismatchedDebits: 1, missingDebits: 1, matchedDebits: 0,
  })
})

it('keeps incomplete coverage unknown and refuses foreign or conflicting operation rows', () => {
  expect(reconcileShopWallet({ ...base, complete: false, rows: [purchased] })).toMatchObject({
    recordedPaidBalance: null, unattributedCoins: null, missingDebits: null, orphanDebits: null,
    balanceDiscontinuities: null, complete: false,
  })
  expect(() => reconcileShopWallet({ ...base, rows: [{ ...purchased, userId: '222' }] })).toThrow('Unexpected Shop wallet owner')
  expect(() => reconcileShopWallet({ ...base, rows: [purchased, operation(purchase, 2, 50, 200, 4)] }))
    .toThrow('Conflicting Shop wallet operation')
})
