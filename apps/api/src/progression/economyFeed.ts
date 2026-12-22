import { createHash } from 'node:crypto'
import type { Container } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { addEconomyTransaction, emptyEconomyDaily, grantDistribution, shopEconomyTotals, type EconomyDaily } from './economyDaily.js'
import { isGiftKey } from './giftReceipt.js'
import { validateShopGift, type StoredShopGift } from './shopGiftStore.js'
import { addClaimedShopCoins, addShopOperation, addShopPaintDebit } from './shopEconomyDaily.js'
import { decodeShopOperationRecord } from './shopReceiptRecord.js'
import { projectDaily, readDaily } from './dailyFeed.js'

export const ECONOMY_PARTITION = 'economy-daily-v1'
// A throughput hint only. Oversized pages are split by the projection writer.
const ECONOMY_PAGE_SIZE = 40

function shopMarker(kind: 'receipt' | 'debit' | 'gift', owner: string, id: string): string {
  const digest = createHash('sha256').update(JSON.stringify([kind, owner, id])).digest('hex')
  return `shop-event:${digest}`
}

function paintOverflowMarker(owner: unknown, id: string): string | undefined {
  if (!isPlayerId(owner)) return undefined
  const digest = createHash('sha256').update(JSON.stringify([owner, id])).digest('hex')
  return `paint-overflow:${digest}`
}

function utcDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}

function shopChange(change: { kind?: string }) {
  const saved = decodeShopOperationRecord(change)
  if (!saved) throw new Error('Invalid Shop operation in EconomyDaily feed.')
  const { userId, receipt } = saved
  if (receipt.command.kind === 'equip') return null
  return { date: utcDate(receipt.timestamp), deduplicationId: shopMarker('receipt', userId, receipt.operationId),
    countTransaction: false, apply: (totals: EconomyDaily) => addShopOperation(shopEconomyTotals(totals), receipt) }
}

function giftChange(change: { kind?: string }) {
  const owner = paintOwner(change)
  if (!isPlayerId(owner) || !('key' in change) || !isGiftKey(change.key)) throw new Error('Invalid Shop gift identity in economy feed.')
  const gift = validateShopGift(change as StoredShopGift, owner, change.key)
  if (gift.status !== 'claimed' || gift.rewardKind !== 'shop-coins') return null
  if (gift.claimedAt === undefined) throw new Error('Missing Shop gift claim time.')
  return { date: utcDate(gift.claimedAt), deduplicationId: shopMarker('gift', owner, gift.key),
    countTransaction: false, apply: (totals: EconomyDaily) => addClaimedShopCoins(shopEconomyTotals(totals), gift.quantity) }
}

function paintOwner(change: { kind?: string }): unknown {
  return 'userId' in change ? change.userId : undefined
}

function economyChange(change: { kind?: string }) {
  const testReceipt = 'isTest' in change && change.isTest === true
  if (change.kind === 'shop-gift') return testReceipt ? null : giftChange(change)
  if (change.kind === 'shop-operation') return testReceipt ? null : shopChange(change)
  return change.kind === 'paint-transaction' ? paintChange(change, testReceipt) : null
}

function paintChange(change: { kind?: string }, testReceipt: boolean) {
  const tx = decodePaintTransaction(change)
  if (!tx) throw new Error('Invalid paint transaction in EconomyDaily feed')
  if (tx.type === 'opening-balance') return null
  if (tx.type === 'shop-sale') {
    if (testReceipt) return null
    const owner = paintOwner(change)
    if (!isPlayerId(owner)) throw new Error('Invalid Shop paint debit owner.')
    return { date: utcDate(tx.timestamp), deduplicationId: shopMarker('debit', owner, tx.sourceId),
      countTransaction: false, apply: (totals: EconomyDaily) => addShopPaintDebit(shopEconomyTotals(totals), tx) }
  }
  const overflowId = paintOverflowMarker(paintOwner(change), tx.id)
  return { date: utcDate(tx.timestamp), ...(overflowId ? { overflowId } : {}),
    apply: (totals: EconomyDaily) => addEconomyTransaction(totals, tx) }
}

export function projectEconomy(players: Container, store: Container) {
  return projectDaily<EconomyDaily>(players, store, { partition: ECONOMY_PARTITION, name: 'EconomyDaily',
    empty: emptyEconomyDaily, maxPageSize: ECONOMY_PAGE_SIZE, resumableOverflow: true, change: economyChange })
}

export async function readEconomyDay(store: Container, date: string) {
  const day = await readDaily<EconomyDaily>(store, ECONOMY_PARTITION, date, emptyEconomyDaily)
  return { ...day, ...grantDistribution(day.totals) }
}
