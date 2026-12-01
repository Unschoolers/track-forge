import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { getConfig, type ApiConfig } from './config.js'
import { gameUser } from './auth.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { decodeContent, encodeContent, ensureDocumentFits, type CompressedContent } from './compressedContent.js'
import { digest, isDigest } from './trackBackup.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'

const kinds = { track: ['tracks', 'trackId', 6_000_000], score: ['records', 'leaderboardId', 500_000],
  ghost: ['ghosts', 'ghostId', 1_000_000] } as const
type Kind = keyof typeof kinds
interface Row {
  id: string
  key: string
  hash: string
  createdAt: number
  userId: string
  kind: 'personal-sync'
  payload: CompressedContent
  _etag: string
}
interface Policy {
  consolidationPlan(kind: Kind, key: string, snapshots: readonly { id: string; content: string; createdAt: number }[]):
    { remove: string[]; content?: string }
}
const policyUrl = new URL('./personal-sync-policy.mjs', import.meta.url)
const loadPackagedPolicy = (): Promise<Policy> => import(policyUrl.href) as Promise<Policy>
export function personalCompactionEnabled() { return process.env.TRACKFORGE_SYNC_COMPACTION_ENABLED === 'true' }

export async function compactPersonalKey(config: ApiConfig, kind: Kind, partition: string, key: string, apply: boolean,
  loadPolicy: () => Promise<Policy> = loadPackagedPolicy) {
  const [name, partitionField, maximum] = kinds[kind]
  const container = cosmosContainer(config, name)
  // Bound the amount of data considered per operation. Further passes can
  // consolidate remaining versions. Never scan another account or key.
  const result = await container.items.query<{ id: string; bytes: number }>({
    query: 'SELECT TOP 24 c.id, c.payload.bytes FROM c WHERE c.kind = @kind AND c.key = @key ORDER BY c.createdAt DESC',
    parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@key', value: key }],
  }, { partitionKey: partition, maxItemCount: 24 }).fetchAll()
  const summary = { examined: result.resources.length, removable: 0, removed: 0, rawBytesReclaimed: 0,
    createsSnapshot: false, skipped: false }
  if (result.resources.length < 2) return summary
  if (result.resources.length > 24 || result.resources.some(row => !isDigest(row.id) || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || row.bytes > maximum) ||
      result.resources.reduce((sum, row) => sum + row.bytes, 0) > 16_000_000) {
    return { ...summary, skipped: true }
  }
  const rows: Row[] = []
  const snapshots: { id: string; content: string; createdAt: number }[] = []
  for (const entry of result.resources) {
    let row: Row | undefined
    try { row = (await withCosmosRetry(() => container.item(entry.id, partition).read<Row>())).resource }
    catch (error) { if (isNotFoundError(error)) return { ...summary, skipped: true }; throw error }
    if (!row || row.id !== entry.id || row.kind !== 'personal-sync' || row.key !== key ||
        digest(JSON.stringify(['personal-sync', row.userId])) !== partition || !row._etag ||
        !isDigest(row.hash) || !Number.isSafeInteger(row.createdAt) || row.payload?.bytes !== entry.bytes ||
        digest(JSON.stringify([kind, key, row.hash])) !== row.id) throw new Error('Invalid compaction source.')
    const content = decodeContent(row.payload, maximum)
    if (digest(content) !== row.hash) throw new Error('Corrupted compaction source.')
    rows.push(row)
    snapshots.push({ id: row.id, content, createdAt: row.createdAt })
  }
  const policy = await loadPolicy()
  const plan = policy.consolidationPlan(kind, key, snapshots)
  if (!plan.remove.length || !plan.content) return summary
  const owner = rows[0]!.userId
  const hash = digest(plan.content)
  const id = digest(JSON.stringify([kind, key, hash]))
  const keep = rows.find(row => row.id === id)
  const deleted = rows.filter(row => plan.remove.includes(row.id))
  if (deleted.length !== plan.remove.length || deleted.some(row => row.id === id || row.userId !== owner) ||
      (keep && keep.userId !== owner)) throw new Error('Invalid compaction plan.')
  if (Buffer.byteLength(plan.content) > maximum) return { ...summary, skipped: true }
  const replacement = { id, [partitionField]: partition, key, hash, userId: owner, kind: 'personal-sync',
    createdAt: keep?.createdAt ?? Date.now(), payload: { ...(keep?.payload ?? encodeContent(plan.content, maximum)) } }
  ensureDocumentFits(replacement)
  const rawBytesReclaimed = deleted.reduce((sum, row) => sum + row.payload.bytes, 0) - (keep ? 0 : replacement.payload.bytes)
  const report = { ...summary, removable: deleted.length, rawBytesReclaimed, createsSnapshot: !keep }
  if (!apply) return report
  // The replacement and every deletion commit in the SAME partition batch.
  // A conflicting concurrent compaction or missing source aborts all changes.
  try {
    const batch = await container.items.batch([
      keep ? { operationType: 'Replace', id, ifMatch: keep._etag, resourceBody: replacement }
        : { operationType: 'Create', resourceBody: replacement },
      ...deleted.map(row => ({ operationType: 'Delete' as const, id: row.id, ifMatch: row._etag })),
    ], partition)
    const statuses = batch.result?.map(operation => operation.statusCode) ?? []
    if (statuses.length === deleted.length + 1 && statuses.every(status => status >= 200 && status < 300)) {
      return { ...report, removed: deleted.length }
    }
    if (statuses.some(status => [404, 409, 412].includes(status))) return { ...report, skipped: true }
    throw new Error('Personal compaction transaction failed: ' + statuses.join(','))
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined
    if ([error, cause].some(value => isNotFoundError(value) || isConflictError(value) || isPreconditionFailedError(value))) {
      return { ...report, skipped: true }
    }
    throw error
  }
}

function target(body: Record<string, unknown>) {
  const { kind, key } = body
  if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind) || typeof key !== 'string' || !key || key.length > 512) {
    throw new HttpError(400, 'Invalid compaction target.')
  }
  return { kind: kind as Kind, key }
}

/** Private client maintenance runs only after the client completes its pull/push.
 * Track history requires the explicit operator review path, never automatic deletion. */
export async function personalCompactionHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    if (!personalCompactionEnabled()) return response(200, { enabled: false }, origin)
    const body = await readBody(request)
    const { kind, key } = target(body)
    if (kind === 'track') throw new HttpError(400, 'Track consolidation requires explicit review.')
    return response(200, { enabled: true, ...await compactPersonalKey(config, kind, digest(JSON.stringify(['personal-sync', userId])), key, true) }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Private compaction failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Private compaction unavailable.' }, origin)
  }
}

/** Operator-only, default dry run. No raw payload or account identity returned. */
export async function compactionDiagnosticsHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const body = await readBody(request)
    const { kind, key } = target(body)
    if (!isDigest(body.partition) || (body.apply !== undefined && typeof body.apply !== 'boolean')) throw new HttpError(400, 'Invalid compaction request.')
    const apply = body.apply === true
    if (apply && !personalCompactionEnabled()) throw new HttpError(409, 'Compaction is not enabled.')
    return response(200, { dryRun: !apply, ...await compactPersonalKey(getConfig(), kind, body.partition, key, apply) })
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    context.error('Compaction diagnostics failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Compaction diagnostics unavailable.' })
  }
}
app.http('trackForgePersonalCompaction', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/personal-sync/compact', handler: personalCompactionHandler })
app.http('trackForgeCompactionDiagnostics', { methods: ['POST'], authLevel: 'function',
  route: 'trackforge/diagnostics/personal-sync-compaction', handler: compactionDiagnosticsHandler })
