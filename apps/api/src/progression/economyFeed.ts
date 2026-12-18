import { ChangeFeedStartFrom, type Container, type OperationInput } from '@azure/cosmos'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { isHttpSuccess } from '../http/httpStatus.js'
import { addEconomyTransaction, emptyEconomyDaily, grantDistribution, type EconomyDaily } from './economyDaily.js'

// All days and the checkpoint share one partition so a page commits atomically.
const ECONOMY_PARTITION = 'economy-daily-v1'
const CHECKPOINT = 'checkpoint'
const PAGE_SIZE = 80
const MAX_PAGES = 10
const NOT_MODIFIED = 304
type Change = { kind?: string }
type Day = { id: string; projection: string; totals: EconomyDaily; transactions: number }
type Cursor = { token: string; _etag: string; caughtUpAt?: number | null }

async function dayOperations(store: Container, changes: Change[]): Promise<OperationInput[]> {
  const days = new Map<string, Day>()
  for (const change of changes) {
    if (change.kind !== 'paint-transaction') continue
    const tx = decodePaintTransaction(change)
    if (!tx) throw new Error('Invalid paint transaction in EconomyDaily feed')
    if (tx.type === 'opening-balance') continue
    const id = new Date(tx.timestamp).toISOString().split('T')[0]
    let day = days.get(id)
    if (!day) {
      const { resource } = await store.item(id, ECONOMY_PARTITION).read<Day>()
      day = resource ?? { id, projection: ECONOMY_PARTITION, totals: emptyEconomyDaily(), transactions: 0 }
      days.set(id, day)
    }
    addEconomyTransaction(day.totals, tx)
    day.transactions++
  }
  return Array.from(days.values(), resourceBody => ({ operationType: 'Upsert', resourceBody }))
}

async function commitPage(store: Container, previous: Cursor | undefined, token: string, changes: Change[], caughtUp: boolean) {
  if (!token || (previous && !previous._etag)) throw new Error('Missing EconomyDaily checkpoint metadata')
  const operations = await dayOperations(store, changes)
  const resourceBody = { id: CHECKPOINT, projection: ECONOMY_PARTITION, token,
    caughtUpAt: caughtUp ? Date.now() : previous?.caughtUpAt ?? null }
  operations.push(previous
    ? { operationType: 'Replace', id: CHECKPOINT, ifMatch: previous._etag, resourceBody }
    : { operationType: 'Create', resourceBody })
  const batch = await store.items.batch(operations, ECONOMY_PARTITION)
  if (batch.result?.length !== operations.length || !batch.result.every(op => isHttpSuccess(op.statusCode))) {
    throw new Error('EconomyDaily page transaction failed')
  }
}

export async function projectEconomy(players: Container, store: Container) {
  for (let page = 0; page < MAX_PAGES; page++) {
    const { resource } = await store.item(CHECKPOINT, ECONOMY_PARTITION).read<Cursor>()
    const changeFeedStartFrom = resource ? ChangeFeedStartFrom.Continuation(resource.token) : ChangeFeedStartFrom.Beginning()
    const feed = players.items.getChangeFeedIterator<Change>({ changeFeedStartFrom, maxItemCount: PAGE_SIZE })
    const next = await feed.readNext()
    const caughtUp = next.statusCode === NOT_MODIFIED
    if (!caughtUp && !isHttpSuccess(next.statusCode)) throw new Error(`EconomyDaily feed failed: ${next.statusCode}`)
    await commitPage(store, resource, next.continuationToken, caughtUp ? [] : next.result, caughtUp)
    if (caughtUp) return
  }
}

export async function readEconomyDay(store: Container, date: string) {
  const { resource: cursor } = await store.item(CHECKPOINT, ECONOMY_PARTITION).read<Cursor>()
  const { resource: day } = await store.item(date, ECONOMY_PARTITION).read<Day>()
  const totals = day?.totals ?? emptyEconomyDaily()
  return { date, caughtUpAt: cursor?.caughtUpAt ?? null, transactions: day?.transactions ?? 0,
    totals, ...grantDistribution(totals) }
}
