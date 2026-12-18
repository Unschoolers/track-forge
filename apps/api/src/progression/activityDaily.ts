import { CAR_IDS, isCarId, type CarId } from '../../../../src/domain/carId.js'
import { matchLegacyRace, type ActivitySummary } from './activityIdentity.js'

export type ActivityDaily = {
  legacy: number
  builds: number
  finishes: number
  winOnly: number
  byCar: Record<CarId, number>
  unknownCar: number
}

export function emptyActivityDaily(): ActivityDaily {
  return { legacy: 0, builds: 0, finishes: 0, winOnly: 0,
    byCar: Object.fromEntries(CAR_IDS.map(car => [car, 0])) as Record<CarId, number>, unknownCar: 0 }
}

function decodeSummary(value: unknown): ActivitySummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid activity summary.')
  const summary = value as Record<string, unknown>
  if (summary.kind === 'build' || summary.kind === 'win-only') {
    if (summary.car !== undefined) throw new Error('Invalid activity summary car.')
    return summary.kind === 'build' ? { kind: 'build' } : { kind: 'win-only' }
  }
  if (summary.kind !== 'finish' || (summary.car !== undefined && !isCarId(summary.car))) {
    throw new Error('Invalid activity summary.')
  }
  return { kind: 'finish', ...(summary.car === undefined ? {} : { car: summary.car as CarId }) }
}

function applySummary(totals: ActivityDaily, summary: ActivitySummary | undefined): void {
  if (!summary) { totals.legacy++; return }
  if (summary.kind === 'build') { totals.builds++; return }
  if (summary.kind === 'win-only') { totals.winOnly++; return }
  totals.finishes++
  if (summary.car === undefined) totals.unknownCar++
  else totals.byCar[summary.car]++
}

export function activityChange(change: { kind?: string; occurredAt?: number; summary?: unknown; fingerprint?: unknown }):
  { date: string; apply: (totals: ActivityDaily) => void } | null {
  if (change.kind !== 'activity-receipt') return null
  if (!Number.isSafeInteger(change.occurredAt) || change.occurredAt === undefined || change.occurredAt < 0 ||
      !Number.isFinite(new Date(change.occurredAt).getTime())) throw new Error('Invalid activity time.')
  const date = new Date(change.occurredAt).toISOString().split('T')[0]
  const summary = change.summary === undefined
    ? matchLegacyRace(change.occurredAt, change.fingerprint)
    : decodeSummary(change.summary)
  return { date, apply: totals => applySummary(totals, summary) }
}
