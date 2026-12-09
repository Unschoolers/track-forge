import { app, type HttpRequest, type InvocationContext, type HttpFunctionOptions } from '@azure/functions'
import { HttpError, readBody, response } from './http.js'
import { migrationFailure } from './migrations/migrationDiagnostics.js'
import { digest, isDigest } from './trackBackup.js'
import { trackLibraryAudit } from './migrations/trackLibraryAudit.js'

export interface MigrationPlan {
  readonly next: string
  readonly operations: number
  readonly counts: Readonly<Record<string, number>>
  readonly payload: unknown
}
export interface DatabaseMigration {
  plan(after: string | undefined, phase: (name: string) => void): Promise<MigrationPlan | undefined>
  apply(plan: MigrationPlan, phase: (name: string) => void): Promise<{ applied: number; counts: Readonly<Record<string, number>> }>
}

// Register only reviewed, pending migrations. Completed implementations are
// removed from the deployment; their history remains in Git.
const migrations: ReadonlyMap<string, DatabaseMigration> = new Map([['track-library-audit-v1', trackLibraryAudit]])
const completed = new Set(['inbox-challenges-v1'])

function parseMigrationInput(body: Record<string, unknown>) {
  const { mode, after, digest } = body
  if ((mode !== 'dry-run' && mode !== 'apply') ||
      (after !== undefined && (typeof after !== 'string' || !after || after.length > 512)) ||
      (mode === 'apply' ? !isDigest(digest) : digest !== undefined) ||
      Object.keys(body).some(key => !['mode', 'after', 'digest'].includes(key))) {
    throw new HttpError(400, 'Invalid migration request.')
  }
  return { mode, after: typeof after === 'string' ? after : undefined, digest: typeof digest === 'string' ? digest : undefined }
}

/** The registry is injectable for contract tests; the HTTP route uses only
 * the static server-side registry, never code or queries supplied by callers. */
export async function databaseMigrationHandler(request: HttpRequest, context: InvocationContext,
  registry = migrations) {
  const started = Date.now()
  let phase = 'validate-request'
  const advance = (name: string) => { phase = name }
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    if (request.headers.get('origin')) throw new HttpError(403, 'Browser invocation is not allowed.')
    const input = parseMigrationInput(await readBody(request, 1024))
    const id = request.params.migrationId
    if (!id || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new HttpError(400, 'Invalid migration ID.')
    if (completed.has(id)) throw new HttpError(410, 'Migration completed and retired.')
    const migration = registry.get(id)
    if (!migration) throw new HttpError(404, 'Unknown database migration.')
    advance('plan-batch')
    const plan = await migration.plan(input.after, advance)
    if (!plan) {
      if (input.mode === 'apply') throw new HttpError(409, 'Migration scope changed; rerun the dry run.')
      return response(200, { done: true })
    }
    advance('validate-plan')
    const approved = digest(JSON.stringify([id, input.after ?? null, plan]))
    if (input.mode === 'dry-run') return response(200, { done: false, next: plan.next, digest: approved,
      operations: plan.operations, counts: plan.counts })
    if (approved !== input.digest || plan.operations === 0) throw new HttpError(409, 'Migration plan changed; rerun the dry run.')
    advance('apply-batch')
    const applied = await migration.apply(plan, advance)
    return response(200, { done: false, next: plan.next, ...applied })
  } catch (error) {
    const diagnostic = migrationFailure(error, phase, context.invocationId, Date.now() - started)
    context.error('Database migration stopped', diagnostic)
    return response(error instanceof HttpError ? error.status : 503, { error: diagnostic.reason, diagnostic })
  }
}

export const databaseMigrationRoute: HttpFunctionOptions = {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/migrations/{migrationId}', handler: databaseMigrationHandler,
}
app.http('trackForgeDatabaseMigration', databaseMigrationRoute)
