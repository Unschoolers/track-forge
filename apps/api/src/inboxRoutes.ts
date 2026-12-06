import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { inboxId } from '../../../src/domain/progression/inbox.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { inboxEnabled, listInbox, markInboxRead } from './inboxStore.js'

export async function inboxHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true' || !inboxEnabled()) return response(503, { error: 'Inbox unavailable.' }, origin)
    const config = getConfig()
    const owner = await gameUser(request, config.googleClientId)
    const now = Date.now()
    if (request.method === 'GET') {
      const before = request.query.get('before') ?? undefined
      if (before !== undefined && !inboxId(before)) throw new HttpError(400, 'Invalid inbox cursor.')
      return response(200, await listInbox(config, owner, now, before), origin)
    }
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const body = await readBody(request, 1024)
    if (Object.keys(body).length !== 1 || !inboxId(body.id)) throw new HttpError(400, 'Invalid message ID.')
    await markInboxRead(config, owner, body.id, now)
    return response(200, { read: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Inbox unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Inbox unavailable.' }, origin)
  }
}

app.http('trackForgeInbox', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/inbox', handler: inboxHandler })
