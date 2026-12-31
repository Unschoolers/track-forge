import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logHttpHandlerFailure } from '../infrastructure/httpFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { MAX_WEEKLY_GHOST_JSON } from '../../../../src/domain/race/weeklyCupGhost.js'
import { gameUser } from '../auth/auth.js'
import { isCupPracticeOwner } from '../admin/adminIdentity.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { listCupDrafts, readCupDraft } from '../admin/cups/adminCupDrafts.js'
import { previewCupPublication, privatePracticeCourse } from '../admin/cups/adminCupPublicationPreview.js'
import { isDigest } from '../tracks/trackBackup.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { resumePracticeCertification, startPracticeCertification, submitPracticeCertification } from './cupPracticeProof.js'
import { recordCupPracticeReceipt, readCupPracticeReceipt } from '../admin/cups/adminCupPracticeReceipt.js'

function isSubmission(action: unknown) {
  return action === 'certification-resume' || action === 'certification-submit'
}

async function processSubmission(config: ApiConfig, body: Record<string, unknown>, userId: string, now: number) {
  if (!isDigest(body.id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice draft.')
  if (body.action === 'certification-resume') return resumePracticeCertification(config, userId, body.id)
  if (typeof body.sessionId !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice session.')
  return submitPracticeCertification(config, { userId, draftId: body.id, sessionId: body.sessionId }, body.raw, now)
}

async function practiceAction(config: ApiConfig, body: Record<string, unknown>, userId: string, now: number) {
  if (body.action === 'list') {
    const drafts = await listCupDrafts(config)
    return { items: drafts.filter(draft => draft.state === 'draft' && !draft.definition.calibration).map(draft => ({
      id: draft.id, title: draft.definition.title, date: draft.definition.date,
      car: draft.definition.car, rounds: draft.tracks.length,
    })) }
  }
  if (isSubmission(body.action)) return processSubmission(config, body, userId, now)
  const draft = await readCupDraft(config, body.id)
  if (draft.definition.calibration) throw new HttpError(HTTP_STATUS.badRequest, 'Verify mixed Cups in Cup Studio.')
  switch (body.action) {
    case 'certification-start': {
      const round = body.round ?? 0
      if (typeof round !== 'number' || !Number.isSafeInteger(round)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice round.')
      return startPracticeCertification(config, draft, userId, now, round)
    }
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
    if (!isCupPracticeOwner(user)) throw new HttpError(HTTP_STATUS.forbidden, 'Administrator access required.')
    const body = await readBody(request, Math.max(MAX_WEEKLY_GHOST_JSON, MAX_REPLAY_BYTES) + 16384)
    const result = await practiceAction(config, body, user, Date.now())
    return response(result && 'status' in result && result.status === 'pending' ? HTTP_STATUS.accepted : HTTP_STATUS.ok, result, origin)
  } catch (error) {
    logHttpHandlerFailure(context, 'Private Cup practice unavailable', error)
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Private Cup practice unavailable.' }, origin)
  }
}
registerHttp('trackForgeCupPractice', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/practice', handler: cupPracticeHandler })
