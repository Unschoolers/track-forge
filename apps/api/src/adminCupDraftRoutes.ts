import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { readCupPracticeReceipt } from './adminCupPracticeReceipt.js'
import { previewCupPublication, privatePracticeCourse } from './adminCupPublicationPreview.js'
import { MAX_CUP_DRAFT_BYTES, deleteCupDraft, draftSummary, listCupDrafts, prepareCupDraft, readCupDraft, saveCupDraft } from './adminCupDrafts.js'

export async function adminCupDraftHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    if (request.method === 'GET') return response(200, { items: await listCupDrafts(config) }, origin)
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const body = await readBody(request, MAX_CUP_DRAFT_BYTES + 4096)
    if (body.action === 'publication-preview' || body.action === 'practice-course') {
      const draft = await readCupDraft(config, body.id)
      const result = body.action === 'publication-preview' ? await previewCupPublication(config, draft, Date.now()) :
        await privatePracticeCourse(draft, body.revision, body.round)
      return response(200, result, origin)
    }
    if (body.action === 'practice-receipt') {
      return response(200, { receipt: await readCupPracticeReceipt(config, await readCupDraft(config, body.id)) }, origin)
    }
    if (body.action === 'open') {
      const draft = await readCupDraft(config, body.id)
      return response(200, { ...draftSummary(draft), files: draft.tracks.map(track => track.content) }, origin)
    }
    if (body.action === 'delete') {
      await deleteCupDraft(config, body.id, body.confirmed)
      return response(204, undefined, origin)
    }
    if (body.action !== 'preview' && body.action !== 'save') throw new HttpError(400, 'Only private draft actions are supported.')
    const draft = await prepareCupDraft(body.draft, Date.now())
    return response(200, body.action === 'preview' ? draftSummary(draft) : await saveCupDraft(config, draft, body.confirmed), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Cup draft operation failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Cup drafts temporarily unavailable. Retry.' }, origin)
  }
}
app.http('trackForgeAdminCupDrafts', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/cup-drafts', handler: adminCupDraftHandler })
