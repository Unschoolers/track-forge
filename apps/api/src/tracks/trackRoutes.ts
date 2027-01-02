import { readBoundedText } from '../http/boundedBody.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { MAX_TRACK_BYTES, TrackBackups } from './trackBackup.js'
import { cosmosTrackMetadata } from './trackStorage.js'
import { validatePublication } from './publicationValidation.js'

const MAX_LIBRARY_CURSOR_CHARS = 8192

export function trackHandler(action: 'backup' | 'library' | 'validate') {
  return async (request: HttpRequest, context: InvocationContext) => {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    const metadata = cosmosTrackMetadata(config)
    if (action === 'library') {
      return await listPrivateTracks(request, metadata, userId, origin)
    }
    const store = new TrackBackups(metadata)
    if (action === 'backup' && request.method === 'POST') {
      const content = await readBoundedText(request, { maxBytes: MAX_TRACK_BYTES }, 'Track backup is too large.')
      return response(HTTP_STATUS.ok, await store.save(userId, content, Date.now()), origin)
    }
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const content = await store.restore(userId, request.query.get('trackId') ?? '', request.query.get('revision') ?? '')
    return action === 'validate' ? response(HTTP_STATUS.ok, await validatePublication(content), origin)
      : { ...response(HTTP_STATUS.ok, undefined, origin), body: content }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Track backup failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Track backup unavailable.' }, origin)
  }
  }
}

async function listPrivateTracks(request: HttpRequest, metadata: ReturnType<typeof cosmosTrackMetadata>, userId: string, origin: string | undefined) {
  if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  const cursor = request.query.get('cursor') ?? undefined
  if (cursor && cursor.length > MAX_LIBRARY_CURSOR_CHARS) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid library cursor.')
  const page = await metadata.list(userId, cursor)
  if (page.items.some(item => item.userId !== userId || item.kind !== 'private-track-revision')) throw new Error('Invalid library partition result.')
  return response(HTTP_STATUS.ok, { items: page.items, ...(page.cursor ? { cursor: page.cursor } : {}) }, origin)
}

export const trackBackupHandler = trackHandler('backup')
for (const action of ['backup', 'library', 'validate'] as const) {
  registerHttp(`trackForgeTrack${action}`, { methods: action === 'backup' ? ['GET', 'POST', 'OPTIONS'] : ['GET', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/tracks/${action}`, handler: trackHandler(action) })
}
