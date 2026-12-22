import { ChangeFeedStartFrom, type Container, type JSONObject, type OperationInput } from '@azure/cosmos'
import { isHttpSuccess } from '../http/httpStatus.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const CHECKPOINT = 'checkpoint'
const PAGE_SIZE = 80
const MAX_PAGES = 10
const NOT_MODIFIED = 304
type Change = { kind?: string }
type Day<T> = { id: string; projection: string; totals: T; transactions: number }
type Cursor = { token: string; _etag: string; caughtUpAt?: number | null }

type Projection<T> = {
  partition: string
  name: string
  empty: () => T
  maxPageSize?: number
  change: (change: Change) => {
    date: string
    deduplicationId?: string
    countTransaction?: boolean
    apply: (totals: T) => void
  } | null
}

async function markerExists(store: Container, partition: string, id: string): Promise<boolean> {
  try {
    const { resource } = await withCosmosRetry(() => store.item(id, partition).read<{ id: string; projection: string }>())
    if (!resource) return false
    if (resource.id !== id || resource.projection !== partition) throw new Error('Invalid analytics event marker.')
    return true
  } catch (error) {
    if (isNotFoundError(error)) return false
    throw error
  }
}

async function dayOperations<T extends JSONObject>(store: Container, projection: Projection<T>, changes: Change[]): Promise<OperationInput[]> {
  const days = new Map<string, Day<T>>()
  const markers = new Set<string>()
  for (const change of changes) {
    const update = projection.change(change)
    if (!update) continue
    const marker = update.deduplicationId
    if (marker) {
      if (markers.has(marker) || await markerExists(store, projection.partition, marker)) continue
      markers.add(marker)
    }
    const id = update.date
    let day = days.get(id)
    if (!day) {
      const { resource } = await store.item(id, projection.partition).read<Day<T>>()
      day = resource ?? { id, projection: projection.partition, totals: projection.empty(), transactions: 0 }
      days.set(id, day)
    }
    update.apply(day.totals)
    if (update.countTransaction !== false) day.transactions++
  }
  return [
    ...Array.from(markers, id => ({ operationType: 'Create' as const, resourceBody: { id, projection: projection.partition } })),
    ...Array.from(days.values(), resourceBody => ({ operationType: 'Upsert' as const, resourceBody })),
  ]
}

async function commitPage<T extends JSONObject>(store: Container, projection: Projection<T>, previous: Cursor | undefined,
  page: { token: string; changes: Change[]; caughtUp: boolean }) {
  const { token, changes, caughtUp } = page
  if (!token || (previous && !previous._etag)) throw new Error(`Missing ${projection.name} checkpoint metadata`)
  const operations = await dayOperations(store, projection, changes)
  const resourceBody = { id: CHECKPOINT, projection: projection.partition, token,
    caughtUpAt: caughtUp ? Date.now() : previous?.caughtUpAt ?? null }
  operations.push(previous
    ? { operationType: 'Replace', id: CHECKPOINT, ifMatch: previous._etag, resourceBody }
    : { operationType: 'Create', resourceBody })
  const batch = await store.items.batch(operations, projection.partition)
  if (batch.result?.length !== operations.length || !batch.result.every(op => isHttpSuccess(op.statusCode))) {
    throw new Error(`${projection.name} page transaction failed`)
  }
}

export async function projectDaily<T extends JSONObject>(players: Container, store: Container, projection: Projection<T>) {
  for (let page = 0; page < MAX_PAGES; page++) {
    const { resource } = await store.item(CHECKPOINT, projection.partition).read<Cursor>()
    const changeFeedStartFrom = resource ? ChangeFeedStartFrom.Continuation(resource.token) : ChangeFeedStartFrom.Beginning()
    const maxItemCount = projection.maxPageSize ?? PAGE_SIZE
    const feed = players.items.getChangeFeedIterator<Change>({ changeFeedStartFrom, maxItemCount })
    const next = await feed.readNext()
    const caughtUp = next.statusCode === NOT_MODIFIED
    if (!caughtUp && !isHttpSuccess(next.statusCode)) throw new Error(`${projection.name} feed failed: ${next.statusCode}`)
    if (projection.maxPageSize && !caughtUp && next.result.length > maxItemCount) throw new Error(`${projection.name} feed page exceeds its batch budget`)
    await commitPage(store, projection, resource, { token: next.continuationToken, changes: caughtUp ? [] : next.result, caughtUp })
    if (caughtUp) return
  }
}

export async function readDaily<T>(store: Container, partition: string, date: string, empty: () => T) {
  const { resource: cursor } = await store.item(CHECKPOINT, partition).read<Cursor>()
  const { resource: day } = await store.item(date, partition).read<Day<T>>()
  return { date, caughtUpAt: cursor?.caughtUpAt ?? null, transactions: day?.transactions ?? 0,
    totals: day?.totals ?? empty() }
}
