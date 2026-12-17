import type { OutfitHistorySource, ProgressionHistory } from '../../../../src/domain/progression/progressionHistory.js'
import type { PlayerProgress } from './progress.js'

/** Only project receipts that were already committed with player progression. */
export function progressionHistory(progress: Pick<PlayerProgress, 'driverProgress' | 'weeklyCupXp'> | null | undefined, outfits: readonly OutfitHistorySource[] = []): ProgressionHistory {
  const races = (progress?.driverProgress?.receipts ?? []).map(receipt => ({
    raceId: receipt.raceId, xp: receipt.xp, newStars: receipt.newStars,
    ...(receipt.details ? { at: receipt.details.at, car: receipt.details.car, mode: receipt.details.mode } : {}),
  })).reverse()
  const cups = Object.entries(progress?.weeklyCupXp ?? {}).map(([week, receipt]) => ({
    week: Number(week), xp: receipt.xp, settled: receipt.settled,
  })).sort((a, b) => b.week - a.week)
  return { races, cups, ...(outfits.length ? { outfits } : {}) }
}
