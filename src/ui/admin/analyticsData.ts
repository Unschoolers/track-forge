import { CAR_IDS } from '@/domain/carId'
import { PAINT_COLORS } from '@/domain/progression/paintColors'

export const sourceLabels = {
  'quest-reward': 'Quests', 'inbox-gift': 'Gifts', 'driver-level-reward': 'Driver levels', 'live-event-reward': 'Live events',
}
export type Report = 'economy' | 'activity'
const error = 'Invalid analytics response.'
function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(error)
  return value as Record<string, unknown>
}
function count(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(error)
  return value
}
function counts<K extends string>(value: unknown, keys: readonly K[]) {
  const data = object(value)
  return Object.fromEntries(keys.map(key => [key, count(data[key])])) as Record<K, number>
}

export function decodeReport(value: unknown, report: Report, days: number) {
  const data = object(value)
  if (data.report !== report || !Array.isArray(data.trend) || data.trend.length !== days) throw new Error(error)
  const trend = data.trend.map(item => {
    const row = object(item)
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error(error)
    return { date: row.date, count: count(row.count) }
  })
  const caughtUpAt = data.caughtUpAt === null ? null : count(data.caughtUpAt)
  if (report === 'activity') return { report, trend, caughtUpAt, byCar: counts(data.byCar, CAR_IDS),
    finishes: count(data.finishes), builds: count(data.builds), legacy: count(data.legacy),
    winOnly: count(data.winOnly), unknownCar: count(data.unknownCar) }
  return { report, trend, caughtUpAt, granted: counts(data.granted, Object.keys(PAINT_COLORS) as (keyof typeof PAINT_COLORS)[]),
    sources: counts(data.sources, Object.keys(sourceLabels) as (keyof typeof sourceLabels)[]), spent: count(data.spent),
    convertedIn: count(data.convertedIn), convertedOut: count(data.convertedOut) }
}
export type ReportData = ReturnType<typeof decodeReport>
