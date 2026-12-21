import type { HttpRequest, InvocationContext } from '@azure/functions'
import { publishedCupRacerArtwork } from '../admin/racerStore.js'
import { HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { readCupManifest } from './weeklyCupManifestStore.js'

const slots = new Set(['common', 'rare', 'super-rare', 'legendary', 'avatar', 'avatar-common', 'avatar-rare', 'avatar-super-rare', 'avatar-legendary'])
const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }

function previewWeek(raw: string | undefined): number {
  const week = Number(raw)
  if (!isWeeklyCupId(week) || String(week) !== raw) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup week.')
  return week
}

/** Serve only the exact racer selected for a published, already available Cup.
 * Preview access never releases a racer or grants an award. */
export async function cupRacerPreviewHandler(request: HttpRequest, context: InvocationContext) {
  try {
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const week = previewWeek(request.params.week)
    const slot = request.params.slot ?? ''
    if (!slots.has(slot)) throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
    const config = getConfig()
    if (week > await activeCupWeek(config, Date.now())) throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
    const manifest = await readCupManifest(config, week)
    if (!manifest?.racerReward || manifest.racerReward.id !== request.params.id ||
        manifest.racerReward.revision !== request.params.revision)
      throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
    const data = await publishedCupRacerArtwork(manifest.racerReward, slot)
    const match = /^data:image\/(png|webp);base64,(.+)$/.exec(data)
    if (!match?.[2]) throw new Error('Invalid artwork encoding.')
    return { status: HTTP_STATUS.ok, headers: { ...headers, 'Content-Type': `image/${match[1]}` }, body: Buffer.from(match[2], 'base64') }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    logBackendException(context, 'Cup racer preview unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup racer preview unavailable.' })
  }
}

registerHttp('trackForgeCupRacerPreview', { methods: ['GET'], authLevel: 'anonymous',
  route: 'trackforge/cup-racer-art/{week}/{id}/{revision}/{slot}', handler: cupRacerPreviewHandler })
