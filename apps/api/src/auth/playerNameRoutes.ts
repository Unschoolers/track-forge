import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { ensureRegisteredPlayerName, registeredPlayerName, reservePlayerName } from './playerNames.js'

export async function playerNameHandler(request: HttpRequest, context: InvocationContext, claimOnly = false) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const owner = await gameUser(request, config.googleClientId)
    const name = request.method === 'GET' ? await registeredPlayerName(config, owner) :
      await (claimOnly ? ensureRegisteredPlayerName : reservePlayerName)(config, owner, (await readBody(request)).name)
    return response(HTTP_STATUS.ok, { name }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Player name unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Player name unavailable.' }, origin)
  }
}
registerHttp('trackForgePlayerName', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/profile/name', handler: playerNameHandler })

registerHttp('trackForgeEnsurePlayerName', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/profile/name/ensure', handler: (request, context) => playerNameHandler(request, context, true) })
