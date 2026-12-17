import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isRemoteCupCourseId } from '../../../../src/domain/race/remoteCupCourse.js'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'
import { isDigest } from '../tracks/trackBackup.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { activeCupWeek, effectiveCupWindow } from './cupEffectiveSchedule.js'

function courseRequest(request: HttpRequest, current: number) {
  const rawWeek = request.query.get('week')
  const week = Number(rawWeek)
  const revision = request.query.get('revision')
  const trackId = request.query.get('trackId')
  if (!isWeeklyCupId(week) || rawWeek !== String(week) || week > current ||
      !isDigest(revision) || !isRemoteCupCourseId(trackId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup course request.')
  return { week, revision, trackId }
}

/** Stored candidates are not public: only the selected manifest grants access. */
export async function weeklyCupCourseHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    await gameUser(request, config.googleClientId)
    const now = Date.now()
    const { week, revision, trackId } = courseRequest(request, await activeCupWeek(config, now))
    const manifest = await readCupManifest(config, week)
    if (!manifest || manifest.revision !== revision || !manifest.snapshot.trackIds.includes(trackId))
      throw new HttpError(HTTP_STATUS.notFound, 'Cup course unavailable.')
    if (usesCupPartition(week) && !isVerifiedCup(manifest.snapshot))
      throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup selection unavailable.')
    const window = await effectiveCupWindow(config, { schemaVersion: 1, source: 'published', revision, snapshot: manifest.snapshot })
    if (usesCupPartition(week) && (!window || now < window.startsAt))
      throw new HttpError(HTTP_STATUS.notFound, 'Cup course unavailable.')
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Published Cup course is missing.')
    return response(HTTP_STATUS.ok, course, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Weekly Cup course unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Weekly Cup course unavailable.' }, origin)
  }
}
registerHttp('trackForgeWeeklyCupCourse', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/course', handler: weeklyCupCourseHandler })
