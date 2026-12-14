import { isWeeklyCupId, weeklyCupId, PODIUM_SETTLEMENT_GRACE_MS } from '../../../src/domain/race/cupLeaderboard.js'
import type { CupEffectiveWindow, WeeklyCupConfiguration } from '../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from './config.js'
import { reapUnstartedCupWriters } from '../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycle, readCupLifecycle } from './cupLifecycleStore.js'
import { HttpError } from './httpError.js'

/** Competition identity is distinct from the nominal UTC week. */
export async function activeCupWeek(config: ApiConfig, now: number): Promise<number> {
  const nominal = weeklyCupId(now)
  if (!isWeeklyCupId(nominal)) return nominal
  const plan = (await readCupLifecycle(config, nominal))?.state.committed?.plan
  return plan && now >= plan.next.startsAt ? plan.next.week : nominal
}

/** Settlement never uses a changed ruleset or an unresolved result mutation. */
export async function requireCupSettlementReady(config: ApiConfig, selection: WeeklyCupConfiguration, now: number): Promise<readonly number[] | undefined> {
  const { week, endsAt } = selection.snapshot
  const observed = (await readCupLifecycle(config, week))?.state
  const state = observed && reapUnstartedCupWriters(observed, now) !== observed
    ? await changeCupLifecycle(config, week, current => reapUnstartedCupWriters(current, now))
    : observed
  const closed = state?.committed?.plan.previous
  if (closed && closed.revision !== selection.revision) throw new Error('Closed Cup revision differs from selected manifest.')
  if (state?.writers.some(writer => writer.week === week && writer.purpose === 'score') ||
      now < (closed?.endsAt ?? endsAt) + PODIUM_SETTLEMENT_GRACE_MS)
    throw new HttpError(409, 'Weekly standings are being finalized. Try again shortly.')
  return state?.committed?.frozenTimes
}

export async function closedCupCandidateWeek(config: ApiConfig, now: number): Promise<number> {
  const normal = Math.floor((now - PODIUM_SETTLEMENT_GRACE_MS) / 86400000) - 7
  const nominal = weeklyCupId(now)
  for (const week of [nominal, nominal - 7]) {
    if (week <= normal || !isWeeklyCupId(week)) continue
    const closed = (await readCupLifecycle(config, week))?.state.committed?.plan.previous
    if (closed && now >= closed.endsAt + PODIUM_SETTLEMENT_GRACE_MS) return week
  }
  return normal
}

/** The nominal snapshot remains the revision payload; lifecycle only changes its time window. */
export async function effectiveCupWindow(config: ApiConfig, selection: WeeklyCupConfiguration): Promise<CupEffectiveWindow | undefined> {
  const { week, startsAt, endsAt } = selection.snapshot
  const [own, preceding] = await Promise.all([readCupLifecycle(config, week),
    isWeeklyCupId(week - 7) ? readCupLifecycle(config, week - 7) : undefined])
  const closed = own?.state.committed?.plan.previous
  const advanced = preceding?.state.committed?.plan.next
  if (!closed && !advanced) return undefined
  for (const slot of [closed, advanced]) {
    if (slot && (slot.week !== week || slot.revision !== selection.revision))
      throw new Error('Cup lifecycle revision differs from selected manifest.')
  }
  return { startsAt: advanced?.startsAt ?? startsAt, endsAt: closed?.endsAt ?? endsAt }
}
export async function withEffectiveCupWindow(config: ApiConfig, selection: WeeklyCupConfiguration): Promise<WeeklyCupConfiguration> {
  const effectiveWindow = await effectiveCupWindow(config, selection)
  return effectiveWindow ? { ...selection, effectiveWindow } : selection
}

export async function isAdvancedSelection(config: ApiConfig, week: number): Promise<boolean> {
  const own = await readCupLifecycle(config, week)
  if (own?.state.committed) return true
  if (!isWeeklyCupId(week - 7)) return false
  const prior = await readCupLifecycle(config, week - 7)
  return prior?.state.committed?.plan.next.week === week
}
