import { CAR_IDS } from '@/domain/carId'
import { PAINT_COLORS } from '@/domain/progression/paintColors'

export const sourceLabels = {
  'quest-reward': 'Quests', 'inbox-gift': 'Gifts', 'driver-level-reward': 'Driver levels', 'live-event-reward': 'Live events',
}
export type Report = 'economy' | 'activity'
const error = 'Invalid analytics response.'
export function analyticsObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(error)
  return value as Record<string, unknown>
}
export function analyticsCount(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(error)
  return value
}
function counts<K extends string>(value: unknown, keys: readonly K[]) {
  const data = analyticsObject(value)
  return Object.fromEntries(keys.map(key => [key, analyticsCount(data[key])])) as Record<K, number>
}

export function decodeReport(value: unknown, report: Report, days: number) {
  const data = analyticsObject(value)
  if (data.report !== report || !Array.isArray(data.trend) || data.trend.length !== days) throw new Error(error)
  const trend = data.trend.map(item => {
    const row = analyticsObject(item)
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error(error)
    return { date: row.date, count: analyticsCount(row.count) }
  })
  const caughtUpAt = data.caughtUpAt === null ? null : analyticsCount(data.caughtUpAt)
  if (report === 'activity') return { report, trend, caughtUpAt, byCar: counts(data.byCar, CAR_IDS),
    finishes: analyticsCount(data.finishes), builds: analyticsCount(data.builds), legacy: analyticsCount(data.legacy),
    winOnly: analyticsCount(data.winOnly), unknownCar: analyticsCount(data.unknownCar) }
  return { report, trend, caughtUpAt, granted: counts(data.granted, Object.keys(PAINT_COLORS) as (keyof typeof PAINT_COLORS)[]),
    sources: counts(data.sources, Object.keys(sourceLabels) as (keyof typeof sourceLabels)[]), spent: analyticsCount(data.spent),
    convertedIn: analyticsCount(data.convertedIn), convertedOut: analyticsCount(data.convertedOut) }
}
export type ReportData = ReturnType<typeof decodeReport>
