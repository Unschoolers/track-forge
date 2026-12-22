import type { Container } from '@azure/cosmos'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { addEconomyTransaction, emptyEconomyDaily, grantDistribution } from './economyDaily.js'
import { projectDaily, readDaily } from './dailyFeed.js'

export const ECONOMY_PARTITION = 'economy-daily-v1'

function economyChange(change: { kind?: string }) {
  if (change.kind !== 'paint-transaction') return null
  const tx = decodePaintTransaction(change)
  if (!tx) throw new Error('Invalid paint transaction in EconomyDaily feed')
  if (tx.type === 'opening-balance' || tx.type === 'shop-sale') return null
  return { date: new Date(tx.timestamp).toISOString().slice(0, 10),
    apply: (totals: ReturnType<typeof emptyEconomyDaily>) => addEconomyTransaction(totals, tx) }
}

export function projectEconomy(players: Container, store: Container) {
  return projectDaily(players, store, { partition: ECONOMY_PARTITION, name: 'EconomyDaily',
    empty: emptyEconomyDaily, change: economyChange })
}

export async function readEconomyDay(store: Container, date: string) {
  const day = await readDaily(store, ECONOMY_PARTITION, date, emptyEconomyDaily)
  return { ...day, ...grantDistribution(day.totals) }
}
