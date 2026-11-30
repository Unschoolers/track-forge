import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { MAX_TRACK_BYTES, TrackBackups } from './trackBackup.js'
import { cosmosTrackMetadata, privateTrackBlobs } from './trackStorage.js'
import { validatePublication } from './publicationValidation.js'

export function trackPreviewAllowed(userId: string): boolean {
  return process.env.TRACKFORGE_TRACKS_ENABLED === 'true' &&
    (process.env.TRACKFORGE_TRACK_PREVIEW_USERS ?? '').split(',').map(id => id.trim()).includes(userId)
}

export function trackHandler(action: 'backup' | 'library' | 'validate') {
  return async (request: HttpRequest, context: InvocationContext) => {
  if (process.env.TRACKFORGE_TRACKS_ENABLED !== 'true') return response(404, { error: 'Not found.' })
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    // Until quota, deletion and rate limiting are implemented, use named test accounts only.
    if (!trackPreviewAllowed(userId)) {
      throw new HttpError(403, 'Track backup preview is not authorized for this account.')
    }
    const metadata = cosmosTrackMetadata(config)
    if (action === 'library') {
      if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
      const cursor = request.query.get('cursor') ?? undefined
      if (cursor && cursor.length > 8192) throw new HttpError(400, 'Invalid library cursor.')
      const page = await metadata.list(userId, cursor)
      if (page.items.some(item => item.userId !== userId || item.kind !== 'private-track-revision')) throw new Error('Invalid library partition result.')
      return response(200, { items: page.items, ...(page.cursor ? { cursor: page.cursor } : {}) }, origin)
    }
    const store = new TrackBackups(metadata, privateTrackBlobs())
    if (action === 'validate') {
      if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
      const content = await store.restore(userId, request.query.get('trackId') ?? '', request.query.get('revision') ?? '')
      return response(200, await validatePublication(content), origin)
    }
    if (request.method === 'POST') {
      if (Number(request.headers.get('content-length')) > MAX_TRACK_BYTES) throw new HttpError(413, 'Track backup is too large.')
      const content = await request.text()
      return response(200, await store.save(userId, content, Date.now()), origin)
    }
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    const content = await store.restore(userId, request.query.get('trackId') ?? '', request.query.get('revision') ?? '')
    return { ...response(200, undefined, origin), body: content }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Track backup failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Track backup unavailable.' }, origin)
  }
  }
}

export const trackBackupHandler = trackHandler('backup')
for (const action of ['backup', 'library', 'validate'] as const) {
  app.http('trackForgeTrack' + action, { methods: action === 'backup' ? ['GET', 'POST', 'OPTIONS'] : ['GET', 'OPTIONS'], authLevel: 'anonymous',
    route: 'trackforge/tracks/' + action, handler: trackHandler(action) })
}
