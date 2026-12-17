import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException, backendExceptionDetails, backendExceptionRecord } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext, HttpFunctionOptions } from '@azure/functions'
import { HttpError, readBody, response } from '../http/http.js'
import { migrationFailure } from './migrationDiagnostics.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../admin/adminIdentity.js'
import { futureCupReset } from './futureCupReset.js'
import { trackLibraryAudit } from './trackLibraryAudit.js'

import type { DatabaseMigration } from './migrationContract.js'

// Register only reviewed, pending migrations. Completed implementations are
// removed from the deployment; their history remains in Git.
const migrations: ReadonlyMap<string, DatabaseMigration> = new Map([
  ['track-library-audit-v1', trackLibraryAudit],
  ['future-cup-reset-v1', futureCupReset],
])
const completed = new Set(['inbox-challenges-v1', 'track-library-repair-v2', 'track-archives-v1', 'weekly-cup-history-v1'])

function parseMigrationInput(body: Record<string, unknown>) {
  const { mode, after, digest } = body
  if ((mode !== 'dry-run' && mode !== 'apply') ||
      (after !== undefined && (typeof after !== 'string' || !after || after.length > 512)) ||
      (mode === 'apply' ? !isDigest(digest) : digest !== undefined) ||
      Object.keys(body).some(key => !['mode', 'after', 'digest'].includes(key))) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid migration request.')
  }
  return { mode, after: typeof after === 'string' ? after : undefined, digest: typeof digest === 'string' ? digest : undefined }
}

/** The registry is injectable for contract tests; the HTTP route uses only
 * the static server-side registry, never code or queries supplied by callers. */
export async function databaseMigrationHandler(request: HttpRequest, context: InvocationContext,
  registry = migrations) {
  if (request.headers.get('origin')) return response(HTTP_STATUS.forbidden, { error: 'Browser invocation is not allowed.' })
  return executeMigration(request, context, registry)
}

async function executeMigration(request: HttpRequest, context: InvocationContext,
  registry: ReadonlyMap<string, DatabaseMigration>, origin?: string) {
  const started = Date.now()
  let phase = 'validate-request'
  const advance = (name: string) => { phase = name }
  try {
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const input = parseMigrationInput(await readBody(request, 1024))
    const id = request.params.migrationId
    if (!id || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid migration ID.')
    if (completed.has(id)) throw new HttpError(HTTP_STATUS.gone, 'Migration completed and retired.')
    const migration = registry.get(id)
    if (!migration) throw new HttpError(HTTP_STATUS.notFound, 'Unknown database migration.')
    advance('plan-batch')
    const plan = await migration.plan(input.after, advance)
    if (!plan) {
      if (input.mode === 'apply') throw new HttpError(HTTP_STATUS.conflict, 'Migration scope changed; rerun the dry run.')
      return response(HTTP_STATUS.ok, { done: true }, origin)
    }
    advance('validate-plan')
    const approved = digest(JSON.stringify([id, input.after ?? null, plan]))
    if (input.mode === 'dry-run') return response(HTTP_STATUS.ok, { done: false, next: plan.next, digest: approved,
      operations: plan.operations, counts: plan.counts, ...(plan.diagnostics ? { diagnostics: plan.diagnostics } : {}) }, origin)
    if (approved !== input.digest || plan.operations === 0) throw new HttpError(HTTP_STATUS.conflict, 'Migration plan changed; rerun the dry run.')
    advance('apply-batch')
    const applied = await migration.apply(plan, advance)
    return response(HTTP_STATUS.ok, { done: false, next: plan.next, ...applied }, origin)
  } catch (error) {
    const diagnostic = migrationFailure(error, phase, context.invocationId, Date.now() - started)
    context.error('Database migration stopped', backendExceptionRecord({ ...diagnostic, ...backendExceptionDetails(error) }))
    return response(error instanceof HttpError ? error.status : 503, { error: diagnostic.reason, diagnostic }, origin)
  }
}

export const databaseMigrationRoute: HttpFunctionOptions = {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/migrations/{migrationId}', handler: databaseMigrationHandler,
}
registerHttp('trackForgeDatabaseMigration', databaseMigrationRoute)


/** Owner session authorization is independent of the existing function-key runner.
 * Both entrypoints use the same allowlist, dry-run digest and conditional writer. */
export async function adminMigrationHandler(request: HttpRequest, context: InvocationContext,
  registry = migrations, authorize = authorizeModerator) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorize(request)
    if (request.method === 'GET' && !request.params.migrationId) {
      return response(HTTP_STATUS.ok, { available: [...registry.keys()], completed: [...completed] }, origin)
    }
    return await executeMigration(request, context, registry, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Admin migration authorization failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Migration console unavailable.' }, origin)
  }
}
registerHttp('trackForgeAdminMigrationCatalog', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/migrations', handler: adminMigrationHandler })
registerHttp('trackForgeAdminMigrationBatch', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/migrations/{migrationId}', handler: adminMigrationHandler })
