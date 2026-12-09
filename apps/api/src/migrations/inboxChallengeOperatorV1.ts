import type { Container } from '@azure/cosmos'
import { currentId, versionId, createSyncStore, currentSyncDocument, metadata, newer, projection, type SyncRow } from '../personalSyncStore.js'
import { buildInboxMigrationDestination, classifyInboxMigrationTrack } from '../publicationValidation.js'
import { digest, isDigest } from '../trackBackup.js'
import { HttpError } from '../http.js'
import { isNotFoundError, withCosmosRetry } from '../cosmosErrors.js'
import { deletionJobId } from '../accountDeletionContract.js'
import { commitInboxTrackRetirement, previewInboxTrackRetirement, recoverInboxRetirementArchive, verifiedContent, type RetirementStore, type RetirementRequest } from './inboxChallengeTracksV1.js'
import { previewArchivedHistoryDuplicate, deleteArchivedHistoryDuplicate, type ArchivedHistoryDuplicate } from './inboxChallengeHistoryV1.js'

const MAX_ACCOUNT_ROWS = 2000
const MAX_RETIREMENTS = 20

export interface MigrationCandidate {
  readonly key: string
  readonly hash: string
  readonly fingerprint: string
  readonly canonical: boolean
  readonly current: boolean
}
interface DestinationOperation {
  readonly sourceKey: string
  readonly sourceHash: string
  readonly targetKey: string
  readonly targetHash: string
  readonly pendingRetirements: number
}
interface RetirementOperation { readonly request: RetirementRequest; readonly history?: ArchivedHistoryDuplicate }
export interface OperatorPlan {
  readonly version: 1
  readonly owner: string
  readonly destinations: readonly DestinationOperation[]
  readonly retirements: readonly RetirementOperation[]
  readonly history: readonly ArchivedHistoryDuplicate[]
  readonly deferredGroups: number
  readonly retainedHistoricalRows: number
}

/** Stable destination selection. Do not retire an already referenced target;
 * conflicting existing fences require a separate reviewed repair. */
function groupCandidates(candidates: readonly MigrationCandidate[]) {
  const groups = new Map<string, MigrationCandidate[]>()
  for (const candidate of candidates) {
    const group = groups.get(candidate.fingerprint) ?? []
    group.push(candidate)
    groups.set(candidate.fingerprint, group)
  }
  return groups
}

/** Select each group's destination once. Creation and retirement are separate
 * passes so an original is never retired before its destination is durable. */
export function planCandidateGroups(candidates: readonly MigrationCandidate[], pinned: ReadonlySet<string>, occupied: ReadonlySet<string>) {
  const requests: RetirementRequest[] = []
  const missing: { source: MigrationCandidate; targetKey: string; pendingRetirements: number }[] = []
  let deferredGroups = 0
  for (const [fingerprint, group] of groupCandidates(candidates)) {
    const targets = group.filter(row => row.canonical && row.current)
    const pins = group.filter(row => pinned.has(row.key))
    const target = selectDestination(targets, pins, fingerprint)
    if (target) {
      for (const source of group) {
        if (source.key !== target.key) requests.push({ sourceKey: source.key, sourceHash: source.hash, targetKey: target.key, targetHash: target.hash })
      }
      continue
    }
    if (group.length === 1 && group[0]!.canonical) continue
    const destination = missingDestination(group, fingerprint, pins, occupied)
    if (destination) missing.push(destination)
    else deferredGroups++
  }
  return { requests: requests.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)),
    missing: missing.sort((a, b) => a.targetKey.localeCompare(b.targetKey)), deferredGroups }
}

function missingDestination(group: readonly MigrationCandidate[], fingerprint: string, pins: readonly MigrationCandidate[], occupied: ReadonlySet<string>) {
  if (pins.length) return undefined
  const ordered = [...group].sort((a, b) => a.key.localeCompare(b.key))
  const legacyCanonical = ordered.find(row => row.canonical)
  const targetKey = legacyCanonical?.key ?? 'inbox-course-' + fingerprint
  if (!legacyCanonical && occupied.has(targetKey)) return undefined
  return { source: legacyCanonical ?? ordered[0]!, targetKey, pendingRetirements: group.length - Number(!!legacyCanonical) }
}

function selectDestination(targets: readonly MigrationCandidate[], pins: readonly MigrationCandidate[], fingerprint: string) {
  if (pins.length > 1) return undefined
  if (pins.length === 1) return targets.find(row => row.key === pins[0]!.key)
  const deterministic = 'inbox-course-' + fingerprint
  return [...targets].sort((a, b) => Number(b.key === deterministic) - Number(a.key === deterministic) || a.key.localeCompare(b.key))[0]
}

/** Discover only owners with private track rows. Keyset paging avoids exposing
 * player identities in logs or requiring manually maintained account lists. */
export async function discoverNextMigrationAccount(tracks: Container, after = ''): Promise<string | undefined> {
  const iterator = tracks.items.query<string>({
    query: 'SELECT TOP 1 VALUE c.userId FROM c WHERE c.kind = @kind AND IS_STRING(c.userId) AND c.userId > @after ORDER BY c.userId ASC',
    parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@after', value: after }],
  }, { maxItemCount: 1 })
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    // Cosmos SDK legacy fetchNext can expose undefined for empty pages
    // (azure-sdk-for-js#39871). Exhaustion is determined by the iterator,
    // not by an empty page: later pages may still contain accounts.
    for (const owner of page.resources ?? []) {
      if (typeof owner !== 'string' || !/^\d{1,128}$/.test(owner) || owner <= after) throw new Error('Invalid migration account in discovery.')
      return owner
    }
  }
  return undefined
}

export function planDigest(plan: OperatorPlan): string { return digest(JSON.stringify(plan)) }
export function assertApprovedPlan(plan: OperatorPlan, approved: string | undefined): void {
  if (!isDigest(approved) || planDigest(plan) !== approved) throw new Error('Migration plan changed; generate and approve a new dry run.')
}

function operatorStore(container: Container, owner: string) {
  const store = createSyncStore(container, owner, 'track')
  return { ...store, currentId: (key: string) => currentId('track', key), versionId: (key: string, hash: string, sequence: number) => versionId('track', key, hash, sequence),
    latest: async (key: string) => {
      const current = await store.readCurrent(key)
      if (current) return current
      const info = await store.latestLegacy(key)
      if (!info) return null
      const row = await store.read(info.id)
      if (!row) return null
      metadata(row, owner, 'track')
      if (row.key !== key || row.hash !== info.hash || row.id !== info.id) throw new Error('Private migration snapshot changed.')
      return row
    } }
}

export async function requireActiveAccount(players: Container, owner: string): Promise<void> {
  if (!/^\d{1,128}$/.test(owner)) throw new Error('Invalid migration account.')
  try {
    const row = (await withCosmosRetry(() => players.item(deletionJobId, owner).read())).resource
    if (row) throw new HttpError(410, 'Account deletion is pending; migration refused.')
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

async function scanAccount(store: ReturnType<typeof operatorStore>) {
  const page = await withCosmosRetry(() => store.container.items.query<SyncRow>({
    query: 'SELECT TOP 2001 ' + projection + store.filter,
    parameters: store.scope,
  }, { partitionKey: store.partition, maxItemCount: 100 }).fetchAll())
  if (page.resources.length > MAX_ACCOUNT_ROWS) throw new Error('Account exceeds bounded migration scan; use a reviewed large-account migration.')
  const latest = new Map<string, SyncRow>()
  for (const row of page.resources) {
    metadata(row, store.userId, 'track')
    if (newer(row, latest.get(row.key))) latest.set(row.key, row)
  }
  return { latest, rows: page.resources }
}

async function classifyAccount(store: RetirementStore, latest: ReadonlyMap<string, SyncRow>) {
  const candidates: MigrationCandidate[] = []
  for (const [key, row] of latest) {
    if (row.retirement) continue
    const snapshot = await store.latest(key)
    if (!snapshot || snapshot.hash !== row.hash || snapshot.id !== row.id) throw new Error('Account changed during dry run.')
    const identity = await classifyInboxMigrationTrack(verifiedContent(snapshot, store.maximum), key, store.userId)
    if (identity) candidates.push({ key, hash: snapshot.hash, current: snapshot.schemaVersion === 2, ...identity })
  }
  return candidates
}

async function planExistingHistory(store: RetirementStore, latest: ReadonlyMap<string, SyncRow>) {
  const history: ArchivedHistoryDuplicate[] = []
  for (const row of latest.values()) {
    if (!row.retirement) continue
    const archive = await recoverInboxRetirementArchive(store, row.key)
    const duplicate = await previewArchivedHistoryDuplicate(store, row.key, archive.hash)
    if (duplicate) history.push(duplicate)
  }
  return history.sort((a, b) => a.key.localeCompare(b.key))
}

async function planRetirements(store: RetirementStore, requests: readonly RetirementRequest[]) {
  const operations: RetirementOperation[] = []
  for (const request of requests.slice(0, MAX_RETIREMENTS)) {
    await previewInboxTrackRetirement(store, request)
    const history = await previewArchivedHistoryDuplicate(store, request.sourceKey, request.sourceHash)
    operations.push({ request, ...(history ? { history } : {}) })
  }
  return operations
}

async function prepareDestination(store: RetirementStore, sourceKey: string, sourceHash: string, targetKey: string): Promise<string> {
  const source = await store.latest(sourceKey)
  if (!source || source.retirement || source.hash !== sourceHash) throw new HttpError(409, 'Migration source changed.')
  const target = await store.latest(targetKey)
  if (sourceKey === targetKey ? target?.schemaVersion === 2 : !!target) throw new HttpError(409, 'Migration destination changed.')
  const content = await buildInboxMigrationDestination(verifiedContent(source, store.maximum), sourceKey, targetKey, store.userId)
  if (!content) throw new Error('Cannot generate a verified migration destination.')
  return content
}

async function createDestination(store: ReturnType<typeof operatorStore>, operation: DestinationOperation): Promise<void> {
  const content = await prepareDestination(store, operation.sourceKey, operation.sourceHash, operation.targetKey)
  if (digest(content) !== operation.targetHash) throw new HttpError(409, 'Migration destination changed.')
  const key = operation.targetKey
  const hash = operation.targetHash
  const document = currentSyncDocument(store, key, content, hash)
  // Create only, never replace an existing destination. Original sources remain intact.
  await withCosmosRetry(() => store.container.items.create(document))
  const committed = await store.latest(key)
  if (!committed || committed.hash !== hash || verifiedContent(committed, store.maximum) !== content) throw new Error('Migration destination verification failed.')
}

/** Read-only plan for one account; the workflow owns account enumeration. */
export async function planInboxMigration(tracks: Container, players: Container, owner: string, phase: (name: string) => void = () => {}): Promise<OperatorPlan> {
  await requireActiveAccount(players, owner)
  const store = operatorStore(tracks, owner)
  phase('scan-private-tracks')
  const { latest, rows } = await scanAccount(store)
  const fences = [...latest.values()].filter(row => row.retirement)
  const pins = new Set(fences.map(row => row.retirement!.canonicalId))
  phase('verify-signed-courses')
  const candidates = await classifyAccount(store, latest)
  phase('select-canonical-tracks')
  const { requests, missing, deferredGroups } = planCandidateGroups(candidates, pins, new Set(latest.keys()))
  phase('prepare-destinations')
  const destinations: DestinationOperation[] = []
  for (const { source, targetKey, pendingRetirements } of missing.slice(0, MAX_RETIREMENTS)) {
    const content = await prepareDestination(store, source.key, source.hash, targetKey)
    destinations.push({ sourceKey: source.key, sourceHash: source.hash, targetKey, targetHash: digest(content), pendingRetirements })
  }
  phase('verify-retirement-proofs')
  const retirements = await planRetirements(store, requests)
  phase('verify-historical-archives')
  const existing = await planExistingHistory(store, latest)
  const history = existing.slice(0, MAX_RETIREMENTS)
  const retiredKeys = new Set([...retirements.map(row => row.request.sourceKey), ...fences.map(row => row.key)])
  const removable = new Set([...retirements.flatMap(row => row.history ? [row.history.id] : []), ...existing.map(row => row.id)])
  const retainedHistoricalRows = rows.filter(row => row.schemaVersion === undefined && retiredKeys.has(row.key) && !removable.has(row.id)).length
  return { version: 1, owner, destinations, retirements, history, deferredGroups, retainedHistoricalRows }
}

/** Apply only the recomputed, approved plan. A changed source or destination
 * fails closed. Original personal score/ghost containers are never modified. */
export async function applyInboxMigration(tracks: Container, players: Container, plan: OperatorPlan, approved: string, phase: (name: string) => void = () => {}) {
  assertApprovedPlan(plan, approved)
  const store = operatorStore(tracks, plan.owner)
  const check = () => requireActiveAccount(players, plan.owner)
  let retired = 0, deleted = 0, created = 0
  phase('create-destinations')
  for (const operation of plan.destinations) {
    await check()
    await createDestination(store, operation)
    created++
  }
  for (const operation of plan.retirements) {
    phase('commit-retirement')
    await check()
    await commitInboxTrackRetirement(store, operation.request)
    phase('verify-committed-archive')
    const archive = await recoverInboxRetirementArchive(store, operation.request.sourceKey)
    if (archive.hash !== operation.request.sourceHash || archive.retirement.canonicalId !== operation.request.targetKey) throw new Error('Retirement archive verification failed.')
    retired++
    if (operation.history) {
      phase('delete-archived-history')
      await check()
      if (await deleteArchivedHistoryDuplicate(store, operation.history)) deleted++
    }
  }
  phase('delete-archived-history')
  for (const operation of plan.history) {
    await check()
    if (await deleteArchivedHistoryDuplicate(store, operation)) deleted++
  }
  return { retired, deleted, created }
}
