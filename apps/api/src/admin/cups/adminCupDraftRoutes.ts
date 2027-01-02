import { recordAdminAction } from '../adminActionHistory.js'
import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../adminIdentity.js'
import { getConfig } from '../../infrastructure/config.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { readCupPracticeReceipt } from './adminCupPracticeReceipt.js'
import { initializeAutomaticCup } from '../../cups/automaticCupSchedule.js'
import { adminPublicationReadiness, mutateCupPublication } from './adminCupPublicationActions.js'
import { privatePracticeCourse } from './adminCupPublicationPreview.js'
import { editCupDraftMetadata } from './adminCupDraftMetadata.js'
import { adminCupCoursePreviews } from './adminCupCoursePreviews.js'
import { editScheduledCupReward } from '../../cups/cupPartitionSchedule.js'
import { editCupRacerReward, replaceCupLegendaryArtwork } from '../../cups/cupRacerRewardEdit.js'
import { cupExtraReward } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupTrackCatalog } from './adminCupTrackCatalog.js'
import { adminOptimization, enqueueOptimization, isOptimizationAction, removeOptimization } from './cupOptimization.js'
import { adminCupLineCertification, isLineCertificationAction } from './adminCupLineCertification.js'
import { MAX_CUP_DRAFT_BYTES, deleteCupDraft, draftSummary, listCupDrafts, prepareCupDraft, readCupDraft, saveCupDraft } from './adminCupDrafts.js'

/** The client may request an active replacement, but only persisted admission
 * state authorizes preparing its private draft. Publication rechecks the fence. */
export async function canPrepareActiveReplacement(config: ApiConfig, draft: unknown, now: number): Promise<boolean> {
  if (!draft || typeof draft !== 'object' || !('date' in draft) || typeof draft.date !== 'string') return false
  const week = weeklyCupId(now)
  if (draft.date !== new Date(week * 86400000).toISOString().slice(0, 10)) return false
  const manifest = await readCupManifest(config, week)
  if (manifest?.admission !== 'open' || manifest.snapshot.endsAt <= now)
    throw new HttpError(HTTP_STATUS.conflict, 'Only an unlocked server-managed current Cup can be replaced.')
  return true
}

async function editScheduledReward(config: ApiConfig, body: Record<string, unknown>, origin: string, context: InvocationContext) {
  const committed = (week: number, revision: string) => recordAdminAction(context, 'cup-reward-changed', [week, revision])
  if (body.action === 'edit-racer-reward' || body.action === 'replace-legendary-artwork') {
    const edit = body.action === 'replace-legendary-artwork' ? replaceCupLegendaryArtwork : editCupRacerReward
    const manifest = await edit(config, body, undefined, committed)
    return response(HTTP_STATUS.ok, { week: manifest.snapshot.week, revision: manifest.revision, racerReward: manifest.racerReward ?? null }, origin)
  }
  const manifest = await editScheduledCupReward(config, body, undefined, committed)
  return response(HTTP_STATUS.ok, { week: manifest.snapshot.week, revision: manifest.revision, reward: cupExtraReward(manifest) ?? null }, origin)
}

async function reviewPublication(config: ApiConfig, body: Record<string, unknown>, context: InvocationContext, origin: string) {
  if (body.action === 'rename-published') {
    const rename = await mutateCupPublication(config, body,
      (week, revision) => recordAdminAction(context, 'cup-renamed', [week, revision]))
    return response(HTTP_STATUS.ok, rename, origin)
  }
  const result = await mutateCupPublication(config, body)
  const action = body.action === 'publish' ? 'cup-published' : 'cup-cancelled'
  await recordAdminAction(context, action, [result.week, result.revision, context.invocationId])
  return response(HTTP_STATUS.ok, result, origin)
}

async function handleDraftAction(request: HttpRequest, config: ApiConfig, origin: string, context: InvocationContext) {
  const body = await readBody(request, MAX_CUP_DRAFT_BYTES + 4096)
  if (isOptimizationAction(body.action)) return response(HTTP_STATUS.ok, await adminOptimization(config, body, context), origin)
  if (isLineCertificationAction(body.action)) {
    const result = await adminCupLineCertification(config, body, Date.now())
    return response(result?.status === 'pending' ? HTTP_STATUS.accepted : HTTP_STATUS.ok, result, origin)
  }
  if (['edit-racer-reward', 'edit-podium-reward', 'replace-legendary-artwork'].some(action => action === body.action))
    return editScheduledReward(config, body, origin, context)
  if (body.action === 'course-previews')
    return response(HTTP_STATUS.ok, await adminCupCoursePreviews(config, body, Date.now()), origin)
  if (body.action === 'track-list' || body.action === 'track-select')
    return response(HTTP_STATUS.ok, await cupTrackCatalog(config, body, context), origin)
  if (body.action === 'initialize-automatic') {
    const manifest = await initializeAutomaticCup(config, body, undefined,
      row => recordAdminAction(context, 'cup-initialized', [row.snapshot.week, row.revision]))
    return response(HTTP_STATUS.ok, { revision: manifest.revision, week: manifest.snapshot.week, title: manifest.snapshot.title }, origin)
  }
  if (['publish', 'cancel-scheduled', 'rename-published'].some(action => action === body.action))
    return reviewPublication(config, body, context, origin)
  return handleDraftRecordAction(config, body, origin, context)
}

async function handleDraftRecordAction(config: ApiConfig, body: Record<string, unknown>, origin: string, context: InvocationContext) {
  if (body.action === 'publication-preview' || body.action === 'practice-course') {
    const draft = await readCupDraft(config, body.id)
    const result = body.action === 'publication-preview' ? await adminPublicationReadiness(config, draft, Date.now()) :
      await privatePracticeCourse(draft, body.revision, body.round)
    return response(HTTP_STATUS.ok, result, origin)
  }
  if (body.action === 'practice-receipt') {
    return response(HTTP_STATUS.ok, { receipt: await readCupPracticeReceipt(config, await readCupDraft(config, body.id)) }, origin)
  }
  if (body.action === 'edit-draft-metadata')
    return response(HTTP_STATUS.ok, await editCupDraftMetadata(config, body), origin)
  if (body.action === 'open') {
    const draft = await readCupDraft(config, body.id)
    return response(HTTP_STATUS.ok, { ...draftSummary(draft), files: draft.tracks.map(track => track.content) }, origin)
  }
  if (body.action === 'delete') {
    const draft = await deleteCupDraft(config, body.id, body.confirmed)
    try { await removeOptimization(config, draft) }
    catch (error) { logBackendException(context, 'Cup optimization cleanup failed', error) }
    return response(HTTP_STATUS.noContent, undefined, origin)
  }
  return prepareDraftAction(config, body, origin, context)
}

async function prepareDraftAction(config: ApiConfig, body: Record<string, unknown>, origin: string, context: InvocationContext) {
  if (body.action !== 'preview' && body.action !== 'save') throw new HttpError(HTTP_STATUS.badRequest, 'Only private draft actions are supported.')
  const now = Date.now()
  const active = await canPrepareActiveReplacement(config, body.draft, now)
  const draft = await prepareCupDraft(body.draft, now, undefined, active)
  if (body.action === 'preview') return response(HTTP_STATUS.ok, draftSummary(draft), origin)
  const saved = await saveCupDraft(config, draft, body.confirmed)
  // The draft is already durable. The next Studio visit can re-enqueue missing rounds.
  try { await enqueueOptimization(config, draft, body.sourceId) }
  catch (error) { logBackendException(context, 'Cup optimization enqueue failed', error) }
  return response(HTTP_STATUS.ok, saved, origin)
}

export async function adminCupDraftHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, { items: await listCupDrafts(config) }, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    return await handleDraftAction(request, config, origin, context)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup draft operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup drafts temporarily unavailable. Retry.' }, origin)
  }
}
registerHttp('trackForgeAdminCupDrafts', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/cup-drafts', handler: adminCupDraftHandler })
