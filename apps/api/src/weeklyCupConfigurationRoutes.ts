import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { isWeeklyCupId } from '../../../src/domain/race/cupLeaderboard.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { allowedOrigin, HttpError, response } from './http.js'

function requestedWeek(request: HttpRequest, current: number): number {
  const raw = request.query.get('week')
  const week = raw === null ? current : Number(raw)
  if (!isWeeklyCupId(week) || week > current || (raw !== null && raw !== String(week)))
    throw new HttpError(400, 'Invalid or unpublished Cup week.')
  return week
}

/** The selected stored manifest is authoritative; legacy weeks retain their bundled identity. */
export async function weeklyCupConfigurationHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    await gameUser(request, config.googleClientId)
    const current = await activeCupWeek(config, Date.now())
    if (!isWeeklyCupId(current)) throw new HttpError(404, 'Weekly Cup unavailable.')
    const selection = await resolveCupConfiguration(config, requestedWeek(request, current))
    return response(200, await withEffectiveCupWindow(config, selection), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Weekly Cup configuration unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Weekly Cup configuration unavailable.' }, origin)
  }
}

app.http('trackForgeWeeklyCupConfiguration', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup', handler: weeklyCupConfigurationHandler })
