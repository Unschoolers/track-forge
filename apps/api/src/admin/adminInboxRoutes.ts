import { recordAdminAction } from './adminActionHistory.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { activePlayerIds } from '../auth/playerPresence.js'
import { announcementCopy, announcementId, editAnnouncement, listAnnouncements, retractAnnouncement, sendAnnouncement } from './adminInboxStore.js'

async function handleAnnouncementCommand(request: HttpRequest, config: ReturnType<typeof getConfig>, now: number, origin: string, context: InvocationContext) {
  const body = await readBody(request, 8192)
  const id = body.id
  if (!announcementId(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid announcement ID.')
  if (body.action === 'retract') {
    await retractAnnouncement(config, id, now, () => recordAdminAction(context, 'announcement-retracted', [id], now))
    return response(HTTP_STATUS.noContent, undefined, origin)
  }
  if (body.action === 'edit') {
    if (Object.keys(body).length !== 6 || typeof body.previousTitle !== 'string' || typeof body.previousBody !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid edit.')
    const copy = announcementCopy(body.title, body.body, 0)
    const result = await editAnnouncement(config, id, { copy, previous: { title: body.previousTitle, body: body.previousBody } }, now,
      revision => recordAdminAction(context, 'announcement-edited', [id, revision], now))
    return response(HTTP_STATUS.ok, result, origin)
  }
  if (body.action !== 'send') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid announcement action.')
  const copy = announcementCopy(body.title, body.body, body.sprayCans ?? 0, body.challenge)
  const result = await sendAnnouncement(config, id, copy, now)
  await recordAdminAction(context, 'announcement-sent', [id], result.createdAt)
  return response(HTTP_STATUS.ok, result, origin)
}

export async function adminInboxHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    const now = Date.now()
    if (request.method === 'GET') {
      const [items, audience] = await Promise.all([listAnnouncements(config, now), activePlayerIds(config, now)])
      return response(HTTP_STATUS.ok, { items, audience: audience.length }, origin)
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    return await handleAnnouncementCommand(request, config, now, origin, context)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Admin announcement operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Announcement unavailable. Refresh before retrying.' }, origin)
  }
}
registerHttp('trackForgeAdminInbox', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/inbox', handler: adminInboxHandler })
