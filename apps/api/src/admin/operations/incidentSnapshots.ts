import { createHash, randomUUID } from 'node:crypto'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { serviceErrorDetails } from '../../infrastructure/serviceErrorDetails.js'
import { incidentIsChecked, incidentTrackingId, type IncidentTracking } from './incidentTracking.js'
import type { IncidentTrackingStore } from './incidentTrackingStore.js'
import { PAGE_LIMIT, readIncidentWindow, type IncidentGroup, type IncidentScope, type IncidentWindow } from './incidentQuery.js'

const CACHE_MS = 60_000
const SNAPSHOT_MS = 300_000
const MAX_SNAPSHOTS = 12
const TOKEN_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const SERVICES = ['all', 'rewards', 'career', 'authentication', 'verification', 'other'] as const
const SEVERITIES = ['all', 'degraded', 'informational'] as const
const REVIEWS = ['all', 'unchecked', 'checked'] as const
const TRACKING_READ_BATCH = 8
type Service = typeof SERVICES[number]
type Severity = typeof SEVERITIES[number]
type Review = typeof REVIEWS[number]
interface Filters { window: IncidentWindow; service: Service; severity: Severity; review: Review }
interface Group extends IncidentGroup { reference: string; classification: 'degraded' | 'informational' }
interface Snapshot { id: string; owner: string; window: IncidentWindow; scope: IncidentScope; groups: Group[]; truncated: boolean; created: number }
const SUSTAINED_MS = 300_000

function bad(): never { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident filters or reference.') }
function stale(): never { throw new HttpError(HTTP_STATUS.conflict, 'Incident snapshot expired. Refresh observations.') }

export function monitoringOwner(authorization: string | null) {
  // Never store a bearer token or share a cached snapshot across sessions.
  return createHash('sha256').update(JSON.stringify([process.env.TRACKFORGE_ADMIN_GOOGLE_SUB, process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID, authorization])).digest('hex')
}

export function parseFilters(body: Record<string, unknown>): Filters {
  if (Object.keys(body).some(key => !['window', 'service', 'severity', 'review', 'cursor'].includes(key))) bad()
  const window = readIncidentWindow({ window: body.window })
  const service = SERVICES.find(value => value === (body.service === undefined ? 'all' : body.service))
  const severity = SEVERITIES.find(value => value === (body.severity === undefined ? 'all' : body.severity))
  const review = REVIEWS.find(value => value === (body.review === undefined ? 'all' : body.review))
  if (!service || !severity || !review) return bad()
  return { window, service, severity, review }
}

export function readReference(value: unknown): string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value) ? value : bad()
}

function serviceOf(group: IncidentGroup): Service {
  if (group.operation.startsWith('Reward')) return 'rewards'
  if (group.operation.startsWith('Career')) return 'career'
  if (group.operation.startsWith('Authentication')) return 'authentication'
  if (group.operation === 'Replay verification' || group.operation.startsWith('Ranked') || group.operation.startsWith('Owned ghost')) return 'verification'
  return 'other'
}

export function classify(group: IncidentGroup): Group['classification'] {
  return group.code === HTTP_STATUS.tooManyRequests || (group.observed > 1 && Date.parse(group.lastSeen) - Date.parse(group.firstSeen) >= SUSTAINED_MS)
    ? 'degraded' : 'informational'
}

function matches(group: Group, filters: Filters) {
  return (filters.service === 'all' || serviceOf(group) === filters.service) &&
    (filters.severity === 'all' || group.classification === filters.severity)
}

async function trackingFor(groups: Group[], store?: IncidentTrackingStore): Promise<ReadonlyMap<string, IncidentTracking>> {
  if (!store) return new Map()
  if (store.readMany) return store.readMany(groups)
  const records = new Map<string, IncidentTracking>()
  for (let start = 0; start < groups.length; start += TRACKING_READ_BATCH) {
    const batch = groups.slice(start, start + TRACKING_READ_BATCH)
    const results = await Promise.all(batch.map(async group => [incidentTrackingId(group), await store.read(group)] as const))
    for (const [id, tracking] of results) if (tracking) records.set(id, tracking)
  }
  return records
}

async function observedTracking(groups: Group[], store?: IncidentTrackingStore) {
  try { return { tracking: await trackingFor(groups, store), reviewStatus: 'available' as const } }
  catch (error) {
    return { tracking: new Map<string, IncidentTracking>(), reviewStatus: 'unavailable' as const,
      reviewError: serviceErrorDetails(error) }
  }
}

async function page(snapshot: Snapshot, filters: Filters, offset: number, store?: IncidentTrackingStore) {
  const { tracking, ...review } = await observedTracking(snapshot.groups, store)
  const reviewed = snapshot.groups.map(group => ({
    ...group, checked: incidentIsChecked(group, tracking.get(incidentTrackingId(group))),
  }))
  const candidates = reviewed.filter(group => matches(group, filters))
  const eligible = (group: typeof reviewed[number]) => filters.review === 'all' || group.checked === (filters.review === 'checked')
  const matching = candidates.filter(eligible)
  if (offset && offset >= candidates.length) return stale()
  const groups: typeof reviewed = []
  let next = offset
  while (next < candidates.length && groups.length < PAGE_LIMIT) {
    const group = candidates[next++]
    if (group && eligible(group)) groups.push(group)
  }
  const hasMore = candidates.slice(next).some(eligible)
  const estimated = reviewed.reduce((sum, row) => sum + row.estimated, 0)
  if (!Number.isSafeInteger(estimated)) throw new Error('Invalid incident total.')
  const unchecked = reviewed.filter(group => !group.checked)
  const degraded = unchecked.filter(group => group.classification === 'degraded')
  return { groups, ...review, truncated: snapshot.truncated, matchingGroups: matching.length,
    summary: { groups: reviewed.length, estimated, uncheckedGroups: unchecked.length,
      checkedGroups: reviewed.length - unchecked.length, uncheckedDegradedGroups: degraded.length,
      uncheckedRewardReconciliationGroups: degraded.filter(group => group.operation === 'Reward reconciliation').length },
    nextCursor: hasMore ? `${snapshot.id}:${filters.service}:${filters.severity}${filters.review === 'all' ? '' : `:${filters.review}`}:${next}` : undefined }
}

export function createIncidentSnapshots(now = Date.now, store?: IncidentTrackingStore) {
  const snapshots = new Map<string, Snapshot>()
  function get(id: string, owner: string): Snapshot {
    const snapshot = snapshots.get(id)
    if (!snapshot || snapshot.owner !== owner || now() - snapshot.created >= SNAPSHOT_MS) return stale()
    return snapshot
  }
  function prune() {
    for (const [id, snapshot] of snapshots) {
      if (now() - snapshot.created >= SNAPSHOT_MS) snapshots.delete(id)
    }
    while (snapshots.size >= MAX_SNAPSHOTS) {
      const oldest = snapshots.keys().next().value
      if (!oldest) break
      snapshots.delete(oldest)
    }
  }
  return {
    async cached(owner: string, filters: Filters) {
      for (const snapshot of snapshots.values()) {
        if (snapshot.owner === owner && snapshot.window === filters.window && now() - snapshot.created < CACHE_MS) {
          return { scope: snapshot.scope, evidence: await page(snapshot, filters, 0, store) }
        }
      }
      return undefined
    },
    async save(owner: string, filters: Filters, scope: IncidentScope, groups: IncidentGroup[], truncated: boolean) {
      prune()
      const snapshot: Snapshot = { id: randomUUID(), owner, window: filters.window, scope, created: now(), truncated,
        groups: groups.map(group => ({ ...group, reference: randomUUID(), classification: classify(group) })) }
      snapshots.set(snapshot.id, snapshot)
      return page(snapshot, filters, 0, store)
    },
    async next(owner: string, filters: Filters, cursor: unknown) {
      if (typeof cursor !== 'string' || cursor.length > 100) return bad()
      const parts = cursor.split(':')
      if (parts.length !== 4 && parts.length !== 5) return bad()
      const [id, service, severity] = parts
      const review = parts.length === 4 ? 'all' : parts[3]
      const raw = parts[parts.length - 1]
      if (!/^\d{1,3}$/.test(raw ?? '')) return bad()
      const snapshot = get(readReference(id), owner)
      const offset = Number(raw)
      if (snapshot.window !== filters.window || service !== filters.service || severity !== filters.severity || review !== filters.review || offset < PAGE_LIMIT || (filters.review === 'all' && offset % PAGE_LIMIT)) return stale()
      return { scope: snapshot.scope, evidence: await page(snapshot, filters, offset, store) }
    },
    detail(owner: string, reference: string) {
      for (const snapshot of snapshots.values()) {
        if (snapshot.owner !== owner || now() - snapshot.created >= SNAPSHOT_MS) continue
        const group = snapshot.groups.find(row => row.reference === reference)
        if (group) return { scope: snapshot.scope, group }
      }
      return stale()
    },
  }
}
