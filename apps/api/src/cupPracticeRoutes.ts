import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { MAX_WEEKLY_GHOST_JSON } from '../../../src/domain/race/weeklyCupGhost.js'
import { gameUser } from './auth.js'
import { isFeatureLabOwner } from './adminIdentity.js'
import { getConfig, type ApiConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { readCupDraft } from './adminCupDrafts.js'
import { previewCupPublication, privatePracticeCourse } from './adminCupPublicationPreview.js'
import { recordCupPracticeReceipt, readCupPracticeReceipt } from './adminCupPracticeReceipt.js'

async function practiceAction(config: ApiConfig, body: Record<string, unknown>, now: number) {
  const draft = await readCupDraft(config, body.id)
  switch (body.action) {
    case 'prepare': return previewCupPublication(config, draft, now)
    case 'course': return privatePracticeCourse(draft, body.revision, body.round)
    case 'complete': return recordCupPracticeReceipt(config, draft, body, now)
    case 'receipt': return readCupPracticeReceipt(config, draft)
    default: throw new HttpError(400, 'Invalid Cup practice action.')
  }
}

/** Game credentials are distinct from Admin Center sessions. Only the same
 * configured owner may access private drafts through the game. */
export async function cupPracticeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(503, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    const user = await gameUser(request, config.googleClientId)
    if (!isFeatureLabOwner(user)) throw new HttpError(403, 'Administrator access required.')
    const body = await readBody(request, MAX_WEEKLY_GHOST_JSON + 16384)
    return response(200, await practiceAction(config, body, Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Private Cup practice unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Private Cup practice unavailable.' }, origin)
  }
}
app.http('trackForgeCupPractice', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/practice', handler: cupPracticeHandler })
