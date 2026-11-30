import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { allowedOrigin, HttpError, response } from './http.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { MAX_TRACK_BYTES, TrackBackups } from './trackBackup.js'
import { cosmosTrackMetadata, privateTrackBlobs } from './trackStorage.js'

export async function trackBackupHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_TRACKS_ENABLED !== 'true') return response(404, { error: 'Not found.' })
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    // Until quota, deletion and rate limiting are implemented, use named test accounts only.
    if (!(process.env.TRACKFORGE_TRACK_PREVIEW_USERS ?? '').split(',').map(id => id.trim()).includes(userId)) {
      throw new HttpError(403, 'Track backup preview is not authorized for this account.')
    }
    const store = new TrackBackups(cosmosTrackMetadata(config), privateTrackBlobs())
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
    context.error('Track backup failed', error instanceof Error ? error.message : 'Unknown error')
    return response(503, { error: 'Track backup unavailable.' }, origin)
  }
}

app.http('trackForgeTrackBackup', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/tracks/backup', handler: trackBackupHandler })
