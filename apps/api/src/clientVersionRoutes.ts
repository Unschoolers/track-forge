import { app, type HttpRequest } from '@azure/functions'
import { allowedOrigin, HttpError, response } from './http.js'
import { currentClientVersion } from './clientVersion.js'

export function clientVersionHandler(request: HttpRequest) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    return response(200, currentClientVersion(request), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    throw error
  }
}

app.http('trackForgeClientVersion', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/client-version', handler: clientVersionHandler })
