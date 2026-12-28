import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { publishedSeasons } from '../seasons/registry.js'
import { ADMIN_CUP_CALENDAR_WEEKS, CUP_WEEK_DAYS, type AdminCupCalendar, type AdminCupCalendarSlot } from '../../../../../src/domain/race/adminCupCalendar.js'
import { defaultWeeklyCup, isWeeklyCupId, weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { readCupLifecycle } from '../../cups/cupLifecycleStore.js'
import { adjustedCupWindow, type CupCalendarAdjustment } from '../../../../../src/domain/race/cupCalendarAdjustment.js'
import { CUP_SNAPSHOT_VERSION, isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import type { CupLifecycle } from '../../../../../src/domain/race/cupLifecycle.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../adminIdentity.js'
import { getConfig, type ApiConfig } from '../../infrastructure/config.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { HttpError, response } from '../../http/http.js'
import { cupCalendarReleasePolicy, cupPublicationReleasePolicy, cupShiftedAdvanceReleasePolicy } from '../../cups/cupPublicationRelease.js'
import type { CupManifest } from '../../cups/cupManifestRecord.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { readPartitionedCupGate, scheduledCupRewardEditable } from '../../cups/cupPartitionSchedule.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { naturalPartitionedWindow, projectedPartitionedWindow } from '../../cups/cupPartitionCalendar.js'
import { activeCupWeek, isAdvancedSelection, readCalendarAdjustments, withEffectiveCupWindow } from '../../cups/cupEffectiveSchedule.js'
import { cupRacerRewardEditStatus } from '../../cups/cupRacerRewardEdit.js'

async function verifiedStatus(config: ApiConfig, week: number, revision: string) {
  // Read-only operator status is not a settlement or mutation authority.
  const partitioned = usesCupPartition(week)
  const state = (await readCupLifecycle(config, week, partitioned ? undefined : 'current'))?.state
  if (partitioned && !state) throw new Error('Missing partitioned Cup lifecycle.')
  const { closure, hasFrozenEntrants } = verifiedClosure(state, revision)
  const pending = state?.writers.filter(writer => writer.week === week && writer.proof).length ?? 0
  return { verification: { pending, closure }, hasFrozenEntrants }
}

function verifiedClosure(state: CupLifecycle | undefined, revision: string) {
  const finalization = state?.finalization
  if (finalization) return closureStatus(finalization, finalization.frozenTimes, revision)
  const committed = state?.committed
  return closureStatus(committed?.plan.previous, committed?.frozenTimes, revision)
}

function closureStatus(identity: { revision: string } | undefined, frozen: readonly number[] | undefined, revision: string) {
  if (identity && identity.revision !== revision) throw new Error('Verified Cup closure revision changed.')
  const closure: NonNullable<AdminCupCalendarSlot['verification']>['closure'] = frozen !== undefined ? 'frozen' : identity ? 'finalizing' : 'open'
  return { closure, hasFrozenEntrants: Boolean(frozen?.length) }
}

function publishedCalendarConfiguration(config: ApiConfig, manifest: CupManifest) {
  return withEffectiveCupWindow(config, { schemaVersion: CUP_SNAPSHOT_VERSION, source: 'published',
    revision: manifest.revision, snapshot: manifest.snapshot,
    ...(manifest.rewardOverride === undefined ? {} : { rewardOverride: manifest.rewardOverride }),
    ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }) })
}

async function publishedSlot(config: ApiConfig, manifest: CupManifest, current: number, now: number): Promise<AdminCupCalendarSlot> {
  const week = manifest.snapshot.week
  const partitioned = usesCupPartition(week)
  const configuration = await publishedCalendarConfiguration(config, manifest)
  const locked = week === current && (partitioned || await isAdvancedSelection(config, week))
  const admission = publishedAdmission(manifest, current, locked)
  const status = isVerifiedCup(manifest.snapshot) ? await verifiedStatus(config, week, manifest.revision) : undefined
  const endsAt = configuration.effectiveWindow?.endsAt ?? manifest.snapshot.endsAt
  const racer = await cupRacerRewardEditStatus(manifest, endsAt, status?.hasFrozenEntrants === true, now)
  const cancelAvailable = !partitioned && !status && canCancelPublishedCup(manifest, current, admission)
  return { admission, ...(manifest.racerReward ? { racerReward: manifest.racerReward } : {}), cancelAvailable,
    configuration, ...(status ? { verification: status.verification } : {}), ...racer }
}

function canCancelPublishedCup(manifest: CupManifest, current: number, admission: AdminCupCalendarSlot['admission']) {
  const week = manifest.snapshot.week
  return week > current && admission === 'open' && manifest.revision !== cupSnapshotRevision(weeklyCup(week))
}

function publishedAdmission(manifest: CupManifest, current: number, locked: boolean): AdminCupCalendarSlot['admission'] {
  if (manifest.snapshot.week < current) return 'closed'
  return locked && manifest.admission === 'open' ? 'locked' : manifest.admission
}

async function previousPublishedCup(config: ApiConfig, current: number, now: number) {
  const week = current - CUP_WEEK_DAYS
  if (!usesCupPartition(week)) return
  const manifest = await readCupManifest(config, week)
  if (manifest) return publishedSlot(config, manifest, current, now)
}

async function calendarSlot(config: ApiConfig, week: number, current: number, adjustments: readonly CupCalendarAdjustment[], now: number): Promise<AdminCupCalendarSlot> {
  const manifest = await readCupManifest(config, week)
  if (manifest) return publishedSlot(config, manifest, current, now)
  if (usesCupPartition(week)) return unpublishedForecast(config, week, current, adjustments)
  const snapshot = weeklyCup(week)
  return { admission: week === current ? 'legacy' : 'automatic',
    configuration: await withEffectiveCupWindow(config, { schemaVersion: CUP_SNAPSHOT_VERSION, source: 'bundled', revision: cupSnapshotRevision(snapshot), snapshot }) }
}

/** Forecasts are admin-only projections, never selected competition manifests. */
async function unpublishedForecast(config: ApiConfig, week: number, current: number, adjustments: readonly CupCalendarAdjustment[]): Promise<AdminCupCalendarSlot> {
  const snapshot = defaultWeeklyCup(week)
  const window = usesCupPartition(current) ? await projectedPartitionedWindow(config, week) :
    adjustedCupWindow(adjustments, week) ?? naturalPartitionedWindow(week)
  return { admission: 'unpublished', configuration: { schemaVersion: CUP_SNAPSHOT_VERSION,
    source: 'bundled', revision: cupSnapshotRevision(snapshot), snapshot,
    ...(window ? { effectiveWindow: window, calendarAdjusted: true as const } : {}) } }
}

function canEditDedicatedEnd(active: AdminCupCalendarSlot | undefined, next: AdminCupCalendarSlot | undefined, now: number): boolean {
  const window = active?.configuration.effectiveWindow
  return !!window && now >= window.startsAt && now < window.endsAt && active?.verification?.closure === 'open' && next?.admission === 'open'
}

function canReschedule(slot: AdminCupCalendarSlot, previous: AdminCupCalendarSlot | undefined, now: number, index: number): boolean {
  const start = previous?.configuration.effectiveWindow?.startsAt
  return index >= 2 && usesCupPartition(slot.configuration.snapshot.week - CUP_WEEK_DAYS) && slot.admission === 'open' &&
    previous?.admission === 'open' && slot.verification?.closure === 'open' && previous.verification?.closure === 'open' &&
    start !== undefined && start > now + 300_000
}

async function rewardEditable(config: ApiConfig, slot: AdminCupCalendarSlot, now: number): Promise<boolean> {
  const { snapshot, revision, source } = slot.configuration
  if (source !== 'published' || slot.admission !== 'open' || !usesCupPartition(snapshot.week)) return false
  const gate = await readPartitionedCupGate(createCupRepository(config, snapshot.week), snapshot.week)
  return !!gate && gate.document.revision === revision && scheduledCupRewardEditable(gate.document.effectiveWindow, gate.document.state, now)
}

// The admin catalog supplies compatible options. Calendar authority depends only on the Cup gate.
export function rewardEditActions(editable: boolean) {
  return editable ? { rewardEditAvailable: true } : {}
}

function seasonForCup(seasons: Awaited<ReturnType<typeof publishedSeasons>>, cup: number) {
  const season = seasons.find(item => item.weeks.includes(cup))
  return season ? { title: season.title, week: season.weeks.indexOf(cup) + 1, total: season.weeks.length } : undefined
}

export async function readAdminCupCalendar(config: ApiConfig, now: number): Promise<AdminCupCalendar> {
  const currentWeek = await activeCupWeek(config, now)
  if (!isWeeklyCupId(currentWeek)) throw new HttpError(HTTP_STATUS.notFound, 'Weekly Cup calendar unavailable.')
  const adjustments = usesCupPartition(currentWeek) ? [] : await readCalendarAdjustments(config)
  const seasons = await publishedSeasons(config)
  const [selected, previousSlot] = await Promise.all([
    Promise.all(Array.from({ length: ADMIN_CUP_CALENDAR_WEEKS }, (_, index) => calendarSlot(config, currentWeek + index * CUP_WEEK_DAYS, currentWeek, adjustments, now))),
    previousPublishedCup(config, currentWeek, now),
  ])
  const slots = await Promise.all(selected.map(async (slot, index) => {
    const editable = index > 0 && await rewardEditable(config, slot, now)
    const season = seasonForCup(seasons, slot.configuration.snapshot.week)
    return { ...slot, ...(season ? { season } : {}),
      ...(canReschedule(slot, selected[index - 1], now, index) ? { rescheduleAvailable: true } : {}),
      ...rewardEditActions(editable) }
  }))
  return { currentWeek, slots, ...(previousSlot ? { previousSlot } : {}), releasePolicy: cupPublicationReleasePolicy(),
    ...calendarScheduleActions(currentWeek, slots, now) }
}

function calendarScheduleActions(currentWeek: number, slots: readonly AdminCupCalendarSlot[], now: number) {
  const partitioned = usesCupPartition(currentWeek)
  const dedicatedEnd = partitioned && canEditDedicatedEnd(slots[0], slots[1], now)
  const endEditAvailable = partitioned ? dedicatedEnd : canEditLegacyEnd(currentWeek, slots[0], now)
  const advanceAvailable = dedicatedEnd && !!cupShiftedAdvanceReleasePolicy()
  return { ...(advanceAvailable ? { advanceAvailable } : {}),
    ...(endEditAvailable ? { endEditAvailable } : {}),
    ...(endEditAvailable || slots.some(slot => slot.rescheduleAvailable) ? { endEditPolicy: cupCalendarReleasePolicy() } : {}) }
}

function canEditLegacyEnd(currentWeek: number, active: AdminCupCalendarSlot | undefined, now: number) {
  return Boolean(!usesCupPartition(currentWeek + CUP_WEEK_DAYS) && active?.configuration.effectiveWindow && active.admission !== 'legacy' &&
    (active.configuration.calendarAdjusted || now < active.configuration.snapshot.startsAt))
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
