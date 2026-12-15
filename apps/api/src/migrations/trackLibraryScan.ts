import { metadata, newer, projection, type SyncDocument, type SyncRow, type SyncStore } from '../tracks/personalSyncStore.js'
import { inspectPrivateTrack, type PrivateTrackInspection } from '../tracks/publicationValidation.js'
import { verifiedContent } from '../social/inboxRetirementArchive.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'

export interface InspectedCloudTrack extends PrivateTrackInspection { readonly row: SyncDocument }

export async function scanLatestSyncRows(store: SyncStore) {
  const page = await withCosmosRetry(() => store.container.items.query<SyncRow>({
    query: `SELECT TOP 2001 ${projection}${store.filter}`, parameters: store.scope,
  }, { partitionKey: store.partition, maxItemCount: 100 }).fetchAll())
  if (page.resources.length > 2000) throw new Error('Account exceeds bounded migration scan; use a reviewed large-account migration.')
  const latest = new Map<string, SyncRow>()
  for (const row of page.resources) {
    metadata(row, store.userId, store.kind)
    if (newer(row, latest.get(row.key))) latest.set(row.key, row)
  }
  return { latest, physicalTrackRows: page.resources.length }
}

export async function readVerifiedSyncRow(store: SyncStore, row: SyncRow) {
  const snapshot = await store.read(row.id)
  if (!snapshot || snapshot.hash !== row.hash || snapshot.key !== row.key || snapshot.userId !== store.userId) throw new Error('Private migration snapshot changed.')
  metadata(snapshot, store.userId, store.kind)
  return { snapshot, content: verifiedContent(snapshot, store.maximum) }
}

export async function scanTrackLibrary(store: SyncStore) {
  const { latest, physicalTrackRows } = await scanLatestSyncRows(store)
  const active = [...latest.values()].filter(row => !row.retirement)
  const retired = [...latest.values()].filter(row => row.retirement)
  const inspected: InspectedCloudTrack[] = []
  for (const row of active) {
    const { snapshot, content } = await readVerifiedSyncRow(store, row)
    const result = await inspectPrivateTrack(content, row.key, store.userId)
    if (result) inspected.push({ ...result, row: snapshot })
  }
  return { latest, active, retired, inspected, physicalTrackRows }
}
