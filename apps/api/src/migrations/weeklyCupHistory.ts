import { isWeeklyCupId, weeklyCupId, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { getConfig } from '../config.js'
import { HttpError } from '../http.js'
import { freezeHistoricalCup, hasHistoricalCup, historicalCupManifest } from '../historicalCupManifest.js'
import type { DatabaseMigration } from './migrationContract.js'

function nextWeek(after: string | undefined): number {
  if (after === undefined) return WEEKLY_CUP_START
  const week = Number(after)
  if (!isWeeklyCupId(week) || String(week) !== after) throw new HttpError(400, 'Invalid Cup migration cursor.')
  return week + 7
}

/** One point read per dry-run batch; only closed weeks are in scope. */
export const weeklyCupHistory: DatabaseMigration = {
  async plan(after, phase) {
    const week = nextWeek(after)
    if (week >= weeklyCupId(Date.now())) return undefined
    phase('inspect-historical-cup')
    const manifest = historicalCupManifest(week)
    const exists = await hasHistoricalCup(getConfig(), manifest)
    return { next: String(week), operations: exists ? 0 : 1,
      counts: { existing: exists ? 1 : 0, missing: exists ? 0 : 1 },
      payload: { week, revision: manifest.revision } }
  },
  async apply(plan, phase) {
    const week = Number(plan.next)
    if (!isWeeklyCupId(week) || String(week) !== plan.next || week >= weeklyCupId(Date.now()) || plan.operations !== 1)
      throw new HttpError(409, 'Historical Cup scope changed.')
    const manifest = historicalCupManifest(week)
    const payload = plan.payload as { week?: unknown; revision?: unknown } | null
    if (payload?.week !== week || payload.revision !== manifest.revision)
      throw new HttpError(409, 'Historical Cup definition changed.')
    phase('freeze-historical-cup')
    const created = await freezeHistoricalCup(getConfig(), manifest)
    return { applied: created ? 1 : 0, counts: { frozen: 1 } }
  },
}
