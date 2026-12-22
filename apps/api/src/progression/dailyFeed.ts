import { ChangeFeedStartFrom, type Container, type JSONObject, type OperationInput } from '@azure/cosmos'
import { isHttpSuccess } from '../http/httpStatus.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const CHECKPOINT = 'checkpoint'
const PAGE_SIZE = 80
const MAX_PAGES = 10
const NOT_MODIFIED = 304
const MAX_BATCH_OPERATIONS = 100
const MAX_PAGE_OPERATIONS = MAX_BATCH_OPERATIONS - 1
type Change = { kind?: string }
type Day<T> = { id: string; projection: string; totals: T; transactions: number }
type Cursor = { token?: string; _etag: string; caughtUpAt?: number | null; hasOverflowMarkers?: true; pendingOverflow?: true }

type Projection<T> = {
  partition: string
  name: string
  empty: () => T
  maxPageSize?: number
  resumableOverflow?: boolean
  change: (change: Change) => {
    date: string
    deduplicationId?: string
    overflowId?: string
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

type MarkerMode = 'normal' | 'check-overflow' | 'write-overflow'

function eventMarker<T>(update: NonNullable<ReturnType<Projection<T>['change']>>, mode: MarkerMode) {
  const id = update.deduplicationId ?? (mode === 'normal' ? undefined : update.overflowId)
  const write = Boolean(update.deduplicationId) || mode === 'write-overflow'
  if (write && !id) throw new Error('Cannot resume an analytics event without its immutable identity.')
  return { id, write }
}

async function dayOperations<T extends JSONObject>(
  store: Container, projection: Projection<T>, changes: Change[], mode: MarkerMode,
) {
  const days = new Map<string, Day<T>>()
  const markers = new Set<string>()
  let excess = false
  for (const change of changes) {
    const update = projection.change(change)
    if (!update) continue
    const marker = eventMarker<T>(update, mode)
    if (marker.id && (markers.has(marker.id) || await markerExists(store, projection.partition, marker.id))) continue
    const day = days.get(update.date)
    if (days.size + markers.size + Number(!day) + Number(marker.write) > MAX_PAGE_OPERATIONS) {
      excess = true
      break
    }
    if (marker.id && marker.write) markers.add(marker.id)
    const current = day ?? await readDay(store, projection, update.date)
    update.apply(current.totals)
    if (update.countTransaction !== false) current.transactions++
    days.set(update.date, current)
  }
  const operations: OperationInput[] = [
    ...Array.from(markers, id => ({ operationType: 'Create' as const, resourceBody: { id, projection: projection.partition } })),
    ...Array.from(days.values(), resourceBody => ({ operationType: 'Upsert' as const, resourceBody })),
  ]
  return { operations, excess }
}

async function readDay<T extends JSONObject>(store: Container, projection: Projection<T>, id: string): Promise<Day<T>> {
  const { resource } = await store.item(id, projection.partition).read<Day<T>>()
  return resource ?? { id, projection: projection.partition, totals: projection.empty(), transactions: 0 }
}

type Page = { token: string; changes: Change[]; caughtUp: boolean }

async function stagePage<T extends JSONObject>(store: Container, projection: Projection<T>, previous: Cursor | undefined, changes: Change[]) {
  if (previous?.pendingOverflow) {
    const chunk = await dayOperations(store, projection, changes, 'write-overflow')
    return { ...chunk, hasOverflowMarkers: true as const }
  }
  const normal = await dayOperations(store, projection, changes, previous?.hasOverflowMarkers ? 'check-overflow' : 'normal')
  if (!normal.excess) return { ...normal, hasOverflowMarkers: previous?.hasOverflowMarkers }
  if (!projection.resumableOverflow) throw new Error(`${projection.name} page transaction exceeds the batch limit`)
  const chunk = await dayOperations(store, projection, changes, 'write-overflow')
  return { ...chunk, hasOverflowMarkers: true as const }
}

async function commitPage<T extends JSONObject>(store: Container, projection: Projection<T>, previous: Cursor | undefined, page: Page): Promise<boolean> {
  if (!page.token || (previous && !previous._etag)) throw new Error(`Missing ${projection.name} checkpoint metadata`)
  const { operations, excess, hasOverflowMarkers } = await stagePage(store, projection, previous, page.changes)
  // A partial commit keeps the starting token. Markers suppress those events
  // when the provider returns this page again, even across different boundaries.
  const token = excess ? previous?.token : page.token
  const resourceBody = { id: CHECKPOINT, projection: projection.partition,
    ...(token ? { token } : {}), ...(hasOverflowMarkers ? { hasOverflowMarkers } : {}),
    ...(excess ? { pendingOverflow: true } : {}),
    caughtUpAt: page.caughtUp && !excess ? Date.now() : previous?.caughtUpAt ?? null }
  operations.push(previous
    ? { operationType: 'Replace', id: CHECKPOINT, ifMatch: previous._etag, resourceBody }
    : { operationType: 'Create', resourceBody })
  const batch = await store.items.batch(operations, projection.partition)
  if (batch.result?.length !== operations.length || !batch.result.every(op => isHttpSuccess(op.statusCode))) {
    throw new Error(`${projection.name} page transaction failed`)
  }
  return page.caughtUp && !excess
}

export async function projectDaily<T extends JSONObject>(players: Container, store: Container, projection: Projection<T>) {
  for (let page = 0; page < MAX_PAGES; page++) {
    const { resource } = await store.item(CHECKPOINT, projection.partition).read<Cursor>()
    const changeFeedStartFrom = resource?.token ? ChangeFeedStartFrom.Continuation(resource.token) : ChangeFeedStartFrom.Beginning()
    const feed = players.items.getChangeFeedIterator<Change>({ changeFeedStartFrom, maxItemCount: projection.maxPageSize ?? PAGE_SIZE })
    const next = await feed.readNext()
    const caughtUp = next.statusCode === NOT_MODIFIED
    if (!caughtUp && !isHttpSuccess(next.statusCode)) throw new Error(`${projection.name} feed failed: ${next.statusCode}`)
    if (await commitPage(store, projection, resource, { token: next.continuationToken, changes: caughtUp ? [] : next.result, caughtUp })) return
  }
}

export async function readDaily<T>(store: Container, partition: string, date: string, empty: () => T) {
  const { resource: cursor } = await store.item(CHECKPOINT, partition).read<Cursor>()
  const { resource: day } = await store.item(date, partition).read<Day<T>>()
  return { date, caughtUpAt: cursor?.caughtUpAt ?? null, transactions: day?.transactions ?? 0,
    totals: day?.totals ?? empty() }
}
