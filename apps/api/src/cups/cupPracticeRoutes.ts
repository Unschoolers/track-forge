import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { MAX_WEEKLY_GHOST_JSON } from '../../../../src/domain/race/weeklyCupGhost.js'
import { gameUser } from '../auth/auth.js'
import { isFeatureLabOwner } from '../admin/adminIdentity.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { readCupDraft } from '../admin/cups/adminCupDrafts.js'
import { previewCupPublication, privatePracticeCourse } from '../admin/cups/adminCupPublicationPreview.js'
import { recordCupPracticeReceipt, readCupPracticeReceipt } from '../admin/cups/adminCupPracticeReceipt.js'

async function practiceAction(config: ApiConfig, body: Record<string, unknown>, now: number) {
  const draft = await readCupDraft(config, body.id)
  switch (body.action) {
    case 'prepare': return previewCupPublication(config, draft, now)
    case 'course': return privatePracticeCourse(draft, body.revision, body.round)
    case 'complete': return recordCupPracticeReceipt(config, draft, body, now)
    case 'receipt': return readCupPracticeReceipt(config, draft)
    default: throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup practice action.')
  }
}

/** Game credentials are distinct from Admin Center sessions. Only the same
 * configured owner may access private drafts through the game. */
export async function cupPracticeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    const user = await gameUser(request, config.googleClientId)
    if (!isFeatureLabOwner(user)) throw new HttpError(HTTP_STATUS.forbidden, 'Administrator access required.')
    const body = await readBody(request, MAX_WEEKLY_GHOST_JSON + 16384)
    return response(HTTP_STATUS.ok, await practiceAction(config, body, Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Private Cup practice unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Private Cup practice unavailable.' }, origin)
  }
}
registerHttp('trackForgeCupPractice', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/practice', handler: cupPracticeHandler })
