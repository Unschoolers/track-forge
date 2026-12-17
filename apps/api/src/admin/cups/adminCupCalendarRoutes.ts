import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_CUP_CALENDAR_WEEKS, type AdminCupCalendar, type AdminCupCalendarSlot } from '../../../../../src/domain/race/adminCupCalendar.js'
import { isWeeklyCupId, weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { readCupLifecycle } from '../../cups/cupLifecycleStore.js'
import { CUP_SNAPSHOT_VERSION, isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../adminIdentity.js'
import { getConfig, type ApiConfig } from '../../infrastructure/config.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { HttpError, response } from '../../http/http.js'
import { cupCalendarReleasePolicy, cupPublicationReleasePolicy } from '../../cups/cupPublicationRelease.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { activeCupWeek, isAdvancedSelection, withEffectiveCupWindow } from '../../cups/cupEffectiveSchedule.js'

async function verifiedStatus(config: ApiConfig, week: number, revision: string): Promise<NonNullable<AdminCupCalendarSlot['verification']>> {
  const state = (await readCupLifecycle(config, week, 'Strong'))?.state
  const identity = state?.finalization ?? state?.committed?.plan.previous
  const frozen = state?.finalization?.frozenTimes ?? state?.committed?.frozenTimes
  if (identity && identity.revision !== revision) throw new Error('Verified Cup closure revision changed.')
  return { pending: state?.writers.filter(writer => writer.week === week && writer.proof).length ?? 0,
    closure: frozen !== undefined ? 'frozen' : identity ? 'finalizing' : 'open' }
}

async function calendarSlot(config: ApiConfig, week: number, current: number): Promise<AdminCupCalendarSlot> {
  const manifest = await readCupManifest(config, week)
  if (manifest) {
    const configuration = await withEffectiveCupWindow(config, { schemaVersion: CUP_SNAPSHOT_VERSION, source: 'published',
      revision: manifest.revision, snapshot: manifest.snapshot,
      ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }) })
    const admission = (week === current && await isAdvancedSelection(config, week)) && manifest.admission === 'open' ? 'locked' : manifest.admission
    const verification = isVerifiedCup(manifest.snapshot) ? await verifiedStatus(config, week, manifest.revision) : undefined
    return { admission, cancelAvailable: !isVerifiedCup(manifest.snapshot) && week > current && admission === 'open' && manifest.revision !== cupSnapshotRevision(weeklyCup(week)), configuration,
      ...(verification ? { verification } : {}) }
  }
  const snapshot = weeklyCup(week)
  return { admission: week === current ? 'legacy' : 'automatic',
    configuration: await withEffectiveCupWindow(config, { schemaVersion: CUP_SNAPSHOT_VERSION, source: 'bundled', revision: cupSnapshotRevision(snapshot), snapshot }) }
}

export async function readAdminCupCalendar(config: ApiConfig, now: number): Promise<AdminCupCalendar> {
  const currentWeek = await activeCupWeek(config, now)
  if (!isWeeklyCupId(currentWeek)) throw new HttpError(HTTP_STATUS.notFound, 'Weekly Cup calendar unavailable.')
  const slots = await Promise.all(Array.from({ length: ADMIN_CUP_CALENDAR_WEEKS }, (_, index) =>
    calendarSlot(config, currentWeek + index * 7, currentWeek)))
  const active = slots[0]
  const endEditAvailable = Boolean(active?.configuration.effectiveWindow && active.admission !== 'legacy' &&
    (active.configuration.calendarAdjusted || now < active.configuration.snapshot.startsAt))
  return { currentWeek, slots, releasePolicy: cupPublicationReleasePolicy(),
    ...(endEditAvailable ? { endEditAvailable, endEditPolicy: cupCalendarReleasePolicy() } : {}) }
}

export async function adminCupCalendarHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Calendar is read-only.')
    return response(HTTP_STATUS.ok, await readAdminCupCalendar(getConfig(), Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup calendar unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup calendar unavailable. Retry.' }, origin)
  }
}
registerHttp('trackForgeAdminCupCalendar', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/cup-calendar', handler: adminCupCalendarHandler })
