import { HTTP_STATUS } from '../../http/httpStatus.js'
import { adjustedCupWeekAt, adjustedCupWindow, shortenCupWindow, CUP_END_EDIT_BUFFER_MS, type CupCalendarAdjustment } from '../../../../../src/domain/race/cupCalendarAdjustment.js'
import { isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { withVerifiedCalendarWriter, type CupRecordWrite } from '../../cups/cupScoreWriter.js'
import { isWeeklyCupId, WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { HttpError } from '../../http/http.js'
import { activeCupWeek, readCalendarAdjustments, withEffectiveCupWindow } from '../../cups/cupEffectiveSchedule.js'
import { changeCupLifecycle } from '../../cups/cupLifecycleStore.js'
import { lockCupForResult, readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { editPartitionedCupEnd } from './adminPartitionedCupEnd.js'
import { requireLegacyCupCompetition, usesCupPartition } from '../../cups/cupStorageLocation.js'
import { requireCupCalendarRelease } from '../../cups/cupPublicationRelease.js'

function decodeCommand(body: Record<string, unknown>) {
  const { week, revision, expectedEnd, endsAt } = body
  if (body.action !== 'edit-end-date' || body.confirmed !== true || !isWeeklyCupId(week) ||
      typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof expectedEnd !== 'number' || !Number.isSafeInteger(expectedEnd) ||
      typeof endsAt !== 'number' || !Number.isSafeInteger(endsAt)) throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the selected active Cup and both end dates.')
  return { week, revision, expectedEnd, endsAt }
}
function conflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'The Cup or calendar changed, or the new end is invalid. Refresh the calendar.')
}

async function activeSelection(config: ApiConfig, command: ReturnType<typeof decodeCommand>, now: number) {
  if (await activeCupWeek(config, now) !== command.week) conflict()
  const manifest = await readCupManifest(config, command.week, 'current')
  if (!manifest || manifest.revision !== command.revision || manifest.admission === 'closed') conflict()
  const selected = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    snapshot: manifest.snapshot, revision: manifest.revision })
  // The first edit follows an already committed early advance, before its nominal start.
  // This prevents a competing legacy advance operation from racing the initial anchor.
  if (!selected.effectiveWindow || (!selected.calendarAdjusted && now >= selected.snapshot.startsAt)) conflict()
  const current: CupCalendarAdjustment = { week: command.week, revision: command.revision, ...selected.effectiveWindow }
  return { current, verified: isVerifiedCup(manifest.snapshot) }
}

/** One CAS publishes a new end and the entire derived future calendar. No
 * score records, practice receipts, frozen courses or revision hashes change. */
export async function editActiveCupEnd(config: ApiConfig, body: Record<string, unknown>, clock = Date.now) {
  const command = decodeCommand(body)
  requireCupCalendarRelease(body)
  if (usesCupPartition(command.week)) return editPartitionedCupEnd(config, command, clock)
  const now = clock()
  const { current, verified } = await activeSelection(config, command, now)
  if (current.endsAt === command.endsAt) return current
  if (current.endsAt !== command.expectedEnd) conflict()
  requireLegacyCupCompetition(current.week + 7)
  if (verified) return withVerifiedCalendarWriter(config, current.week, async write => {
    const fresh = await activeSelection(config, command, clock())
    if (!fresh.verified) conflict()
    if (fresh.current.endsAt === command.endsAt) return fresh.current
    if (fresh.current.endsAt !== command.expectedEnd) conflict()
    return applyEndEdit(config, command, fresh.current, clock, write)
  })
  return applyEndEdit(config, command, current, clock, action => action())
}

async function applyEndEdit(config: ApiConfig, command: ReturnType<typeof decodeCommand>,
  current: CupCalendarAdjustment, clock: () => number, write: CupRecordWrite) {
  const now = clock()
  const history = await readCalendarAdjustments(config)
  if (!shortenCupWindow(history, current, command.endsAt, now)) conflict()
  const next = await readCupManifest(config, current.week + 7, 'current')
  if (next?.admission !== 'open') throw new HttpError(HTTP_STATUS.conflict, 'Initialize or publish the next Cup before shortening this Cup.')
  // Freeze the active ruleset, even if no score has been published yet.
  await lockCupForResult(config, current.week, current.revision, clock())
  await write(async () => {
    try { await commitCalendarEdit(config, current, command.endsAt, clock) }
    catch (error) {
      const saved = (await readCalendarAdjustments(config)).find(item => item.week === current.week)
      if (saved?.revision !== current.revision || saved.endsAt !== command.endsAt) throw error
    }
  })
  return { ...current, endsAt: command.endsAt }
}

async function commitCalendarEdit(config: ApiConfig, current: CupCalendarAdjustment, endsAt: number, clock: () => number) {
  await changeCupLifecycle(config, WEEKLY_CUP_START, state => {
    const existing = state.calendarAdjustments ?? []
    const time = clock()
    const activeWeek = adjustedCupWeekAt(existing, time)
    const window = adjustedCupWindow(existing, current.week)
    if (existing.length ? activeWeek !== current.week || window?.endsAt !== current.endsAt :
        time >= current.week * 86400000 - CUP_END_EDIT_BUFFER_MS) return
    const updated = shortenCupWindow(existing, current, endsAt, time)
    return updated ? { ...state, calendarAdjustments: updated } : undefined
  })
}
