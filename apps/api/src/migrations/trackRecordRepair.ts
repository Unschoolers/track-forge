import { currentSyncDocument, type SyncStore } from '../personalSyncStore.js'
import { mergePrivateRecords, type InboxRetirementProof } from '../publicationValidation.js'
import { digest } from '../trackBackup.js'
import { HttpError } from '../http.js'
import { withCosmosRetry } from '../cosmosErrors.js'
import { readVerifiedSyncRow, scanLatestSyncRows } from './trackLibraryScan.js'

export interface RecordCopy {
  readonly kind: 'score' | 'ghost'
  readonly key: string
  readonly previousId: string | null
  readonly previousHash: string | null
  readonly content: string
}

/** Old record rows remain intact for offline devices and rollback. Only the
 * authoritative destination is updated, using the game's normal merge rules. */
export async function planRecordCopies(store: SyncStore, aliases: Readonly<Record<string, InboxRetirementProof>>): Promise<RecordCopy[]> {
  const kind = store.kind
  if (kind !== 'score' && kind !== 'ghost') throw new Error('Invalid record migration kind.')
  if (!Object.keys(aliases).length) return []
  const mapping = kind === 'score' ? Object.fromEntries(Object.entries(aliases).map(([key, proof]) => [key, proof.canonicalId])) :
    Object.assign({}, ...Object.values(aliases).map(proof => proof.ghostKeys)) as Record<string, string>
  const { latest } = await scanLatestSyncRows(store)
  const groups = new Map<string, string[]>()
  for (const key of [...latest.keys()].sort()) {
    const target = Object.hasOwn(mapping, key) ? mapping[key] : undefined
    if (!target || target === key) continue
    const group = groups.get(target) ?? []
    group.push(key)
    groups.set(target, group)
  }
  const copies: RecordCopy[] = []
  for (const [key, sources] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const previous = latest.get(key)
    const inputs = [...(previous ? [previous] : []), ...sources.map(source => latest.get(source)!)]
    const contents = await Promise.all(inputs.map(async row => (await readVerifiedSyncRow(store, row)).content))
    const content = await mergePrivateRecords(kind, key, contents)
    if (digest(content) !== previous?.hash) copies.push({ kind, key, previousId: previous?.id ?? null, previousHash: previous?.hash ?? null, content })
  }
  return copies
}

export async function commitRecordCopy(store: SyncStore, copy: RecordCopy) {
  const current = await store.readCurrent(copy.key)
  const previous = current ?? await store.latestLegacy(copy.key)
  if ((previous?.id ?? null) !== copy.previousId || (previous?.hash ?? null) !== copy.previousHash ||
      (current && !current._etag)) throw new HttpError(409, 'Private snapshots changed; synchronize before migration.')
  const hash = digest(copy.content)
  const doc = currentSyncDocument(store, copy.key, copy.content, hash, previous)
  if (current?._etag) await withCosmosRetry(() => store.container.item(doc.id, store.partition).replace(doc, {
    accessCondition: { type: 'IfMatch', condition: current._etag! },
  }))
  else await withCosmosRetry(() => store.container.items.create(doc))
  if ((await store.readCurrent(copy.key))?.hash !== hash) throw new Error('Migration destination verification failed.')
}
