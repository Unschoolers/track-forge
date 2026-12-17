import { HTTP_STATUS } from '../http/httpStatus.js'
import { adjustedCupWeekAt, adjustedCupWindow } from '../../../../src/domain/race/cupCalendarAdjustment.js'
import { isWeeklyCupId, weeklyCupId, WEEKLY_CUP_START, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { decodeWeeklyCupConfiguration, isVerifiedCup, type CupEffectiveWindow, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { reapUnstartedCupWriters, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycle, readCupLifecycle } from './cupLifecycleStore.js'
import { HttpError } from '../http/httpError.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { readPartitionedCupGate } from './cupPartitionSchedule.js'
import { partitionedNaturalWeekAt } from './cupPartitionCalendar.js'

export async function readCalendarAdjustments(config: ApiConfig) {
  return (await readCupLifecycle(config, WEEKLY_CUP_START, 'Strong'))?.state.calendarAdjustments ?? []
}

/** Competition identity is distinct from the nominal UTC week. */
export async function activeCupWeek(config: ApiConfig, now: number): Promise<number> {
  const nominal = weeklyCupId(now)
  if (!isWeeklyCupId(nominal)) return nominal
  const partitioned = await partitionedNaturalWeekAt(config, now)
  if (partitioned !== undefined) return partitioned
  const shifted = adjustedCupWeekAt(await readCalendarAdjustments(config), now)
  if (shifted !== undefined) return shifted
  const plan = (await readCupLifecycle(config, nominal))?.state.committed?.plan
  return plan && now >= plan.next.startsAt ? plan.next.week : nominal
}

export class CupFinalizingError extends HttpError {
  constructor() { super(HTTP_STATUS.conflict, 'Weekly standings are being finalized. Try again shortly.') }
}

async function settlementLifecycle(config: ApiConfig, week: number, now: number, verified: boolean): Promise<CupLifecycle | undefined> {
  const observed = (await readCupLifecycle(config, week, verified ? 'Strong' : undefined))?.state
  if (!observed || reapUnstartedCupWriters(observed, now) === observed) return observed
  return changeCupLifecycle(config, week, current => reapUnstartedCupWriters(current, now))
}

function settlementClosure(state: CupLifecycle | undefined, revision: string) {
  const closed = state?.committed?.plan.previous
  const finalization = state?.finalization
  if (finalization && finalization.revision !== revision) throw new Error('Finalized Cup revision differs from selected manifest.')
  if (closed && closed.revision !== revision) throw new Error('Closed Cup revision differs from selected manifest.')
  if (finalization && finalization.frozenTimes === undefined) throw new CupFinalizingError()
  return { endsAt: finalization?.endsAt ?? closed?.endsAt,
    frozenTimes: finalization?.frozenTimes ?? state?.committed?.frozenTimes }
}

/** Settlement never uses a changed ruleset or an unresolved result mutation. */
export async function requireCupSettlementReady(config: ApiConfig, selection: WeeklyCupConfiguration, now: number): Promise<readonly number[] | undefined> {
  const { week, endsAt } = selection.snapshot
  const state = await settlementLifecycle(config, week, now, isVerifiedCup(selection.snapshot))
  const closure = settlementClosure(state, selection.revision)
  if (isVerifiedCup(selection.snapshot) && closure.frozenTimes === undefined) throw new CupFinalizingError()
  const shifted = adjustedCupWindow(await readCalendarAdjustments(config), week)
  if (state?.writers.some(writer => writer.week === week && writer.purpose === 'score') ||
      now < (closure.endsAt ?? shifted?.endsAt ?? endsAt) + PODIUM_SETTLEMENT_GRACE_MS)
    throw new CupFinalizingError()
  return closure.frozenTimes
}

export async function closedCupCandidateWeek(config: ApiConfig, now: number): Promise<number> {
  const partitioned = await partitionedNaturalWeekAt(config, now - PODIUM_SETTLEMENT_GRACE_MS)
  if (partitioned !== undefined) return partitioned - 7
  const shifted = adjustedCupWeekAt(await readCalendarAdjustments(config), now - PODIUM_SETTLEMENT_GRACE_MS)
  if (shifted !== undefined) return shifted - 7
  const normal = Math.floor((now - PODIUM_SETTLEMENT_GRACE_MS) / 86400000) - 7
  const nominal = weeklyCupId(now)
  for (const week of [nominal, nominal - 7]) {
    if (week <= normal || !isWeeklyCupId(week)) continue
    const closed = (await readCupLifecycle(config, week))?.state.committed?.plan.previous
    if (closed && now >= closed.endsAt + PODIUM_SETTLEMENT_GRACE_MS) return week
  }
  return normal
}

async function partitionedEffectiveWindow(config: ApiConfig, selection: WeeklyCupConfiguration) {
  const { week } = selection.snapshot
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!gate || gate.document.revision !== selection.revision) throw new Error('Partitioned Cup selection and gate disagree.')
  const decoded = decodeWeeklyCupConfiguration({ ...selection, effectiveWindow: gate.document.effectiveWindow, calendarAdjusted: true })
  if (!decoded?.effectiveWindow) throw new Error('Invalid partitioned Cup effective window.')
  return { window: decoded.effectiveWindow, adjusted: true }
}

/** The nominal snapshot remains the revision payload; lifecycle only changes its time window. */
async function resolveEffectiveCupWindow(config: ApiConfig, selection: WeeklyCupConfiguration) {
  if (usesCupPartition(selection.snapshot.week)) {
    if (selection.source !== 'published') throw new Error('Partitioned Cup requires a published selection.')
    return partitionedEffectiveWindow(config, selection)
  }
  return legacyEffectiveWindow(config, selection)
}

async function legacyEffectiveWindow(config: ApiConfig, selection: WeeklyCupConfiguration) {
  const { week, startsAt, endsAt } = selection.snapshot
  const consistency = isVerifiedCup(selection.snapshot) ? 'Strong' : undefined
  const [own, preceding] = await Promise.all([readCupLifecycle(config, week, consistency),
    isWeeklyCupId(week - 7) ? readCupLifecycle(config, week - 7, consistency) : undefined])
  const closed = own?.state.committed?.plan.previous
  const advanced = preceding?.state.committed?.plan.next
  const adjustments = await readCalendarAdjustments(config)
  const anchor = adjustments.find(item => item.week === week)
  if (anchor && anchor.revision !== selection.revision) throw new Error('Adjusted Cup revision differs from selected manifest.')
  for (const slot of [closed, advanced]) {
    if (slot && (slot.week !== week || slot.revision !== selection.revision))
      throw new Error('Cup lifecycle revision differs from selected manifest.')
  }
  const shifted = adjustedCupWindow(adjustments, week)
  if (shifted) return { window: shifted, adjusted: true }
  if (!closed && !advanced) return undefined
  return { window: { startsAt: advanced?.startsAt ?? startsAt, endsAt: closed?.endsAt ?? endsAt }, adjusted: false }
}
export async function effectiveCupWindow(config: ApiConfig, selection: WeeklyCupConfiguration): Promise<CupEffectiveWindow | undefined> {
  return (await resolveEffectiveCupWindow(config, selection))?.window
}
export async function withEffectiveCupWindow(config: ApiConfig, selection: WeeklyCupConfiguration): Promise<WeeklyCupConfiguration> {
  const effective = await resolveEffectiveCupWindow(config, selection)
  if (!effective) return selection
  return { ...selection, effectiveWindow: effective.window, ...(effective.adjusted ? { calendarAdjusted: true as const } : {}) }
}

export async function isAdvancedSelection(config: ApiConfig, week: number): Promise<boolean> {
  const own = await readCupLifecycle(config, week)
  if (own?.state.committed) return true
  if (!isWeeklyCupId(week - 7)) return false
  const prior = await readCupLifecycle(config, week - 7)
  return prior?.state.committed?.plan.next.week === week
}
