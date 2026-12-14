import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '../../../src/domain/race/cupLeaderboard.js'
import { CUP_SNAPSHOT_VERSION, type WeeklyCupConfiguration } from '../../../src/domain/race/weeklyCupConfiguration.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import { allowedOrigin, HttpError, response } from './http.js'

function requestedWeek(request: HttpRequest, current: number): number {
  const raw = request.query.get('week')
  const week = raw === null ? current : Number(raw)
  if (!isWeeklyCupId(week) || week > current || (raw !== null && raw !== String(week)))
    throw new HttpError(400, 'Invalid or unpublished Cup week.')
  return week
}

/** Compatibility endpoint: explicitly exposes the currently deployed calendar.
 * Remote publication must replace this resolver as part of the coordinated cutover. */
export async function weeklyCupConfigurationHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
    await gameUser(request, getConfig().googleClientId)
    const current = weeklyCupId(Date.now())
    if (!isWeeklyCupId(current)) throw new HttpError(404, 'Weekly Cup unavailable.')
    const snapshot = weeklyCup(requestedWeek(request, current))
    const body: WeeklyCupConfiguration = { schemaVersion: CUP_SNAPSHOT_VERSION, revision: cupSnapshotRevision(snapshot), source: 'bundled', snapshot }
    return response(200, body, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Weekly Cup configuration unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Weekly Cup configuration unavailable.' }, origin)
  }
}

app.http('trackForgeWeeklyCupConfiguration', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup', handler: weeklyCupConfigurationHandler })
