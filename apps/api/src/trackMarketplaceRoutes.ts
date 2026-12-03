import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { registeredPlayerName } from './playerNames.js'
import { cosmosTrackMarketplace } from './trackMarketplace.js'
import { TrackMarketplace } from './trackMarketplace.js'
import { MAX_TRACK_BYTES } from './trackBackup.js'

export function marketplaceHandler(action: 'list' | 'download' | 'publish' | 'unpublish' | 'vote') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(204, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const userId = await gameUser(request, config.googleClientId)
      const marketplace = new TrackMarketplace(cosmosTrackMarketplace(config))
      if (action === 'list') {
        if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
        const localTrackId = request.query.get('localTrackId')
        if (localTrackId !== null) return response(200, await marketplace.findOwned(userId, localTrackId), origin)
        const cursor = request.query.get('cursor') ?? undefined
        if (cursor && cursor.length > 8192) throw new HttpError(400, 'Invalid marketplace cursor.')
        const sort = request.query.get('sort') ?? 'new'
        if (sort !== 'new' && sort !== 'top') throw new HttpError(400, 'Invalid market sort.')
        const search = request.query.get('q')?.trim() ?? ''
        if (search.length > 128) throw new HttpError(400, 'Search is too long.')
        return response(200, await marketplace.list(userId, cursor, sort, search), origin)
      }
      if (action === 'vote') {
        if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
        const raw = await request.text()
        if (Buffer.byteLength(raw, 'utf8') > 1024) throw new HttpError(413, 'Vote is too large.')
        let body: { revision?: unknown; value?: unknown }
        try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'Invalid vote.') }
        if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid vote.')
        return response(200, await marketplace.vote(userId, request.params.trackId ?? '', body.revision, body.value), origin)
      }
      if (action === 'download') {
        if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
        return response(200, await marketplace.download(userId, request.params.trackId ?? ''), origin)
      }
      if (action === 'unpublish') {
        if (request.method !== 'DELETE') throw new HttpError(405, 'Method not allowed.')
        await marketplace.unpublish(userId, request.params.trackId ?? '')
        return response(204, undefined, origin)
      }
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
      const raw = await request.text()
      if (Buffer.byteLength(raw, 'utf8') > MAX_TRACK_BYTES + 4096) throw new HttpError(413, 'Track is too large.')
      let body: { localTrackId?: unknown; content?: unknown }
      try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'Invalid publishing request.') }
      if (!body || typeof body !== 'object' || typeof body.localTrackId !== 'string' || !body.localTrackId || body.localTrackId.length > 256 ||
          typeof body.content !== 'string' || !body.content) throw new HttpError(400, 'Invalid publishing request.')
      const author = await registeredPlayerName(config, userId)
      const published = await marketplace.publish(userId, body.localTrackId, body.content, Date.now(), author)
      return response(200, published, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      const detail = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {}
      // Do not log request bodies, credentials, search text or document IDs.
      context.error('Public track marketplace request failed', {
        action, sort: action === 'list' && request.query.get('sort') === 'top' ? 'top' : undefined,
        name: error instanceof Error ? error.name : 'Unknown error',
        status: typeof detail.statusCode === 'number' ? detail.statusCode : typeof detail.code === 'number' ? detail.code : undefined,
        substatus: typeof detail.substatus === 'number' ? detail.substatus : undefined,
        activityId: typeof detail.activityId === 'string' && /^[a-f0-9-]{36}$/i.test(detail.activityId) ? detail.activityId : undefined,
      })
      return response(503, { error: 'Public track marketplace unavailable.' }, origin)
    }
  }
}

app.http('trackForgePublicTracks', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public', handler: (request, context) => marketplaceHandler(request.method === 'POST' ? 'publish' : 'list')(request, context) })
app.http('trackForgePublicTrack', { methods: ['GET', 'DELETE', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}', handler: (request, context) => marketplaceHandler(request.method === 'DELETE' ? 'unpublish' : 'download')(request, context) })

app.http('trackForgePublicTrackVote', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}/vote', handler: marketplaceHandler('vote') })
