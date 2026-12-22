import { createHash } from 'node:crypto'
import type { Container } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { addEconomyTransaction, emptyEconomyDaily, grantDistribution, shopEconomyTotals, type EconomyDaily } from './economyDaily.js'
import { addShopOperation, addShopPaintDebit } from './shopEconomyDaily.js'
import { decodeShopOperationRecord } from './shopReceiptRecord.js'
import { projectDaily, readDaily } from './dailyFeed.js'

export const ECONOMY_PARTITION = 'economy-daily-v1'
// At most one aggregate and one event marker per input plus the checkpoint.
const ECONOMY_PAGE_SIZE = 40

function shopMarker(kind: 'receipt' | 'debit', owner: string, id: string): string {
  const digest = createHash('sha256').update(JSON.stringify([kind, owner, id])).digest('hex')
  return `shop-event:${digest}`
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

function economyChange(change: { kind?: string }) {
  const testReceipt = 'isTest' in change && change.isTest === true
  if (change.kind === 'shop-operation') return testReceipt ? null : shopChange(change)
  if (change.kind !== 'paint-transaction') return null
  const tx = decodePaintTransaction(change)
  if (!tx) throw new Error('Invalid paint transaction in EconomyDaily feed')
  if (tx.type === 'opening-balance') return null
  if (tx.type === 'shop-sale') {
    if (testReceipt) return null
    const owner = 'userId' in change ? change.userId : undefined
    if (typeof owner !== 'string' || !isPlayerId(owner)) throw new Error('Invalid Shop paint debit owner.')
    return { date: utcDate(tx.timestamp), deduplicationId: shopMarker('debit', owner, tx.sourceId),
      countTransaction: false, apply: (totals: EconomyDaily) => addShopPaintDebit(shopEconomyTotals(totals), tx) }
  }
  return { date: utcDate(tx.timestamp), apply: (totals: EconomyDaily) => addEconomyTransaction(totals, tx) }
}

export function projectEconomy(players: Container, store: Container) {
  return projectDaily<EconomyDaily>(players, store, { partition: ECONOMY_PARTITION, name: 'EconomyDaily',
    empty: emptyEconomyDaily, maxPageSize: ECONOMY_PAGE_SIZE, change: economyChange })
}

export async function readEconomyDay(store: Container, date: string) {
  const day = await readDaily<EconomyDaily>(store, ECONOMY_PARTITION, date, emptyEconomyDaily)
  return { ...day, ...grantDistribution(day.totals) }
}
