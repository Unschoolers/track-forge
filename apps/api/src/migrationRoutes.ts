import { app, type HttpRequest, type InvocationContext, type HttpFunctionOptions } from '@azure/functions'
import { getConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { HttpError, readBody, response } from './http.js'
import { migrationFailure } from './migrations/migrationDiagnostics.js'
import { isDigest } from './trackBackup.js'
import { applyInboxMigration, discoverNextMigrationAccount, planDigest, planInboxMigration, requireActiveAccount } from './migrations/inboxChallengeOperatorV1.js'

function parseMigrationInput(body: Record<string, unknown>) {
  const { mode, after, digest } = body
  if ((mode !== 'dry-run' && mode !== 'apply') ||
      (after !== undefined && (typeof after !== 'string' || !/^\d{1,128}$/.test(after))) ||
      (mode === 'apply' ? !isDigest(digest) : digest !== undefined) ||
      Object.keys(body).some(key => !['mode', 'after', 'digest'].includes(key))) {
    throw new HttpError(400, 'Invalid migration request.')
  }
  return { mode, after: typeof after === 'string' ? after : undefined, digest: typeof digest === 'string' ? digest : undefined }
}

/** Operator only: Azure Functions enforces function-key authentication.
 * No Google/player credential or arbitrary database operation is accepted. */
export async function databaseMigrationHandler(request: HttpRequest, context: InvocationContext) {
  const started = Date.now()
  let phase = 'validate-request'
  const advance = (name: string) => { phase = name }
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    if (request.headers.get('origin')) throw new HttpError(403, 'Browser invocation is not allowed.')
    const input = parseMigrationInput(await readBody(request, 1024))
    advance('configure-cosmos')
    const config = getConfig()
    const tracks = cosmosContainer(config, 'tracks')
    const players = cosmosContainer(config, 'players')
    advance('discover-account')
    const owner = await discoverNextMigrationAccount(tracks, input.after)
    if (!owner) {
      if (input.mode === 'apply') throw new HttpError(409, 'Migration scope changed; rerun the dry run.')
      return response(200, { done: true })
    }
    advance('check-account-deletion')
    try { await requireActiveAccount(players, owner) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 410) throw error
      if (input.mode === 'apply') throw new HttpError(409, 'Account deletion started; rerun the dry run.')
      return response(200, { done: false, next: owner, skipped: true })
    }
    advance('plan-account')
    const plan = await planInboxMigration(tracks, players, owner, advance)
    advance('validate-plan')
    const digest = planDigest(plan)
    const summary = { destinations: plan.destinations.length, pendingRetirements: plan.destinations.reduce((sum, row) => sum + row.pendingRetirements, 0), retirements: plan.retirements.length, historicalDuplicates: plan.history.length + plan.retirements.filter(row => row.history).length,
      deferredGroups: plan.deferredGroups, retainedHistoricalRows: plan.retainedHistoricalRows }
    if (input.mode === 'dry-run') return response(200, { done: false, next: owner, digest, ...summary })
    if (digest !== input.digest) throw new HttpError(409, 'Migration plan changed; rerun the dry run.')
    advance('apply-account')
    const applied = await applyInboxMigration(tracks, players, plan, digest, advance)
    return response(200, { done: false, next: owner, ...applied })
  } catch (error) {
    const diagnostic = migrationFailure(error, phase, context.invocationId, Date.now() - started)
    context.error('Database migration stopped', diagnostic)
    return response(error instanceof HttpError ? error.status : 503, {
      error: diagnostic.reason, diagnostic,
    })
  }
}

export const databaseMigrationRoute: HttpFunctionOptions = {
  methods: ['POST'], authLevel: 'function', route: 'trackforge/migrations/inbox-challenges-v1', handler: databaseMigrationHandler,
}
app.http('trackForgeDatabaseMigration', databaseMigrationRoute)
