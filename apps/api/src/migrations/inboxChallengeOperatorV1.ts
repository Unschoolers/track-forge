import { encodeContent, ensureDocumentFits } from '../compressedContent.js'
import type { Container } from '@azure/cosmos'
import { currentId, versionId, createSyncStore, metadata, newer, projection, type SyncRow } from '../personalSyncStore.js'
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
  readonly owner: string
  readonly sourceKey: string
  readonly sourceHash: string
  readonly targetKey: string
  readonly targetHash: string
  readonly pendingRetirements: number
}
interface RetirementOperation { readonly owner: string; readonly request: RetirementRequest; readonly history?: ArchivedHistoryDuplicate }
interface HistoryOperation { readonly owner: string; readonly history: ArchivedHistoryDuplicate }
export interface OperatorPlan {
  readonly version: 1
  readonly accounts: readonly string[]
  readonly destinations?: readonly DestinationOperation[]
  readonly retirements: readonly RetirementOperation[]
  readonly history: readonly HistoryOperation[]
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

export function planCandidateGroups(candidates: readonly MigrationCandidate[], pinned: ReadonlySet<string>) {
  const groups = groupCandidates(candidates)
  const requests: RetirementRequest[] = []
  let deferredGroups = 0
  for (const [fingerprint, group] of groups) {
    if (group.length < 2) continue
    const targets = group.filter(row => row.canonical && row.current)
    const pins = group.filter(row => pinned.has(row.key))
    const target = selectDestination(targets, pins, fingerprint)
    if (!target) { deferredGroups++; continue }
    for (const source of group.filter(row => row.key !== target.key).sort((a, b) => a.key.localeCompare(b.key))) {
      requests.push({ sourceKey: source.key, sourceHash: source.hash, targetKey: target.key, targetHash: target.hash })
    }
  }
  return { requests: requests.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)), deferredGroups }
}

export function planMissingDestinations(candidates: readonly MigrationCandidate[], pinned: ReadonlySet<string>, occupied: ReadonlySet<string>) {
  const groups = groupCandidates(candidates)
  const results: { source: MigrationCandidate; targetKey: string; pendingRetirements: number }[] = []
  for (const [fingerprint, group] of groups) {
    if (group.some(row => row.canonical && row.current) || group.every(row => row.canonical && group.length === 1) || group.some(row => pinned.has(row.key))) continue
    const ordered = [...group].sort((a, b) => a.key.localeCompare(b.key))
    const legacyCanonical = ordered.find(row => row.canonical)
    const source = legacyCanonical ?? ordered[0]!
    const targetKey = legacyCanonical?.key ?? 'inbox-course-' + fingerprint
    if (!legacyCanonical && occupied.has(targetKey)) continue
    results.push({ source, targetKey, pendingRetirements: group.length - Number(!!legacyCanonical) })
  }
  return results.sort((a, b) => a.targetKey.localeCompare(b.targetKey))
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
    query: 'SELECT DISTINCT VALUE c.userId FROM c WHERE c.kind = @kind AND IS_STRING(c.userId) AND c.userId > @after ORDER BY c.userId ASC',
    parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@after', value: after }],
  }, { maxItemCount: 1 })
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    for (const owner of page.resources) {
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

function operatorStore(container: Container, owner: string): RetirementStore {
  const store = createSyncStore(container, owner, 'track')
  return { ...store, currentId: key => currentId('track', key), versionId: (key, hash, sequence) => versionId('track', key, hash, sequence),
    latest: async key => {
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

async function scanAccount(container: Container, owner: string) {
  const store = createSyncStore(container, owner, 'track')
  const page = await withCosmosRetry(() => container.items.query<SyncRow>({
    query: 'SELECT TOP 2001 ' + projection + store.filter,
    parameters: store.scope,
  }, { partitionKey: store.partition, maxItemCount: 100 }).fetchAll())
  if (page.resources.length > MAX_ACCOUNT_ROWS) throw new Error('Account exceeds bounded migration scan; use a reviewed large-account migration.')
  const latest = new Map<string, SyncRow>()
  for (const row of page.resources) {
    metadata(row, owner, 'track')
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
  const history: HistoryOperation[] = []
  for (const row of latest.values()) {
    if (!row.retirement) continue
    const archive = await recoverInboxRetirementArchive(store, row.key)
    const duplicate = await previewArchivedHistoryDuplicate(store, row.key, archive.hash)
    if (duplicate) history.push({ owner: store.userId, history: duplicate })
  }
  return history.sort((a, b) => a.history.key.localeCompare(b.history.key))
}

async function planRetirements(store: RetirementStore, requests: readonly RetirementRequest[], remaining: number) {
  const operations: RetirementOperation[] = []
  for (const request of requests.slice(0, remaining)) {
    await previewInboxTrackRetirement(store, request)
    const history = await previewArchivedHistoryDuplicate(store, request.sourceKey, request.sourceHash)
    operations.push({ owner: store.userId, request, ...(history ? { history } : {}) })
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

async function createDestination(store: RetirementStore, operation: DestinationOperation): Promise<void> {
  const content = await prepareDestination(store, operation.sourceKey, operation.sourceHash, operation.targetKey)
  if (digest(content) !== operation.targetHash) throw new HttpError(409, 'Migration destination changed.')
  const key = operation.targetKey
  const hash = operation.targetHash
  const document = { id: store.currentId(key), trackId: store.partition, userId: store.userId, kind: 'personal-sync',
    key, hash, schemaVersion: 2, sequence: 1, versionId: store.versionId(key, hash, 1),
    createdAt: Date.now(), payload: encodeContent(content, store.maximum) }
  ensureDocumentFits(document)
  // Create only, never replace an existing destination. Original sources remain intact.
  await withCosmosRetry(() => store.container.items.create(document))
  const committed = await store.latest(key)
  if (!committed || committed.hash !== hash || verifiedContent(committed, store.maximum) !== content) throw new Error('Migration destination verification failed.')
}

/** Bounded metadata scan and signature verification only. No write methods
 * are called, and the plan itself never leaves the CI process. */
export async function planInboxMigration(tracks: Container, players: Container, accounts: readonly string[]): Promise<OperatorPlan> {
  const retirements: RetirementOperation[] = []
  const destinations: DestinationOperation[] = []
  const history: HistoryOperation[] = []
  let deferredGroups = 0
  let retainedHistoricalRows = 0
  const scope = [...new Set(accounts)].sort()
  for (const owner of scope) {
    await requireActiveAccount(players, owner)
    const store = operatorStore(tracks, owner)
    const { latest, rows } = await scanAccount(tracks, owner)
    const pins = new Set([...latest.values()].flatMap(row => row.retirement ? [row.retirement.canonicalId] : []))
    const candidates = await classifyAccount(store, latest)
    const planned = planCandidateGroups(candidates, pins)
    const missing = planMissingDestinations(candidates, pins, new Set(latest.keys()))
    deferredGroups += Math.max(0, planned.deferredGroups - missing.filter(item => item.pendingRetirements + Number(item.source.key === item.targetKey) >= 2).length)
    for (const { source, targetKey, pendingRetirements } of missing.slice(0, Math.max(0, MAX_RETIREMENTS - destinations.length))) {
      const content = await prepareDestination(store, source.key, source.hash, targetKey)
      destinations.push({ owner, sourceKey: source.key, sourceHash: source.hash, targetKey, targetHash: digest(content), pendingRetirements })
    }
    const remaining = Math.max(0, MAX_RETIREMENTS - retirements.length)
    const selected = await planRetirements(store, planned.requests, remaining)
    retirements.push(...selected)
    const existing = await planExistingHistory(store, latest)
    history.push(...existing.slice(0, Math.max(0, MAX_RETIREMENTS - history.length)))
    const retiredKeys = new Set([...selected.map(row => row.request.sourceKey), ...pinsOfSources(latest)])
    const removable = new Set([...selected.flatMap(row => row.history ? [row.history.id] : []), ...existing.map(row => row.history.id)])
    retainedHistoricalRows += rows.filter(row => row.schemaVersion === undefined && retiredKeys.has(row.key) && !removable.has(row.id)).length
  }
  return { version: 1, accounts: scope, destinations, retirements, history, deferredGroups, retainedHistoricalRows }
}

function pinsOfSources(latest: ReadonlyMap<string, SyncRow>): string[] {
  return [...latest.values()].filter(row => row.retirement).map(row => row.key)
}

/** Apply only the recomputed, approved plan. A changed source or destination
 * fails closed. Original personal score/ghost containers are never modified. */
export async function applyInboxMigration(tracks: Container, players: Container, plan: OperatorPlan, approved: string) {
  assertApprovedPlan(plan, approved)
  let retired = 0, deleted = 0, created = 0
  for (const operation of plan.destinations ?? []) {
    await requireActiveAccount(players, operation.owner)
    await createDestination(operatorStore(tracks, operation.owner), operation)
    created++
  }
  for (const operation of plan.retirements) {
    await requireActiveAccount(players, operation.owner)
    const store = operatorStore(tracks, operation.owner)
    await commitInboxTrackRetirement(store, operation.request)
    const archive = await recoverInboxRetirementArchive(store, operation.request.sourceKey)
    if (archive.hash !== operation.request.sourceHash || archive.retirement.canonicalId !== operation.request.targetKey) throw new Error('Retirement archive verification failed.')
    retired++
    if (operation.history) {
      await requireActiveAccount(players, operation.owner)
      if (await deleteArchivedHistoryDuplicate(store, operation.history)) deleted++
    }
  }
  for (const operation of plan.history) {
    await requireActiveAccount(players, operation.owner)
    if (await deleteArchivedHistoryDuplicate(operatorStore(tracks, operation.owner), operation.history)) deleted++
  }
  return { retired, deleted, created }
}
