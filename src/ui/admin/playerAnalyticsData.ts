import { analyticsCount, analyticsObject } from './analyticsData'

const invalid = 'Invalid player analytics response.'
const periods = [7, 30, 90]
const providerKeys = ['email', 'google', 'guest', 'unknown'] as const

function providers(value: unknown, active: number) {
  if (value === undefined || value === null) return value
  const data = analyticsObject(value)
  const counts = { email: analyticsCount(data.email), google: analyticsCount(data.google),
    guest: analyticsCount(data.guest), unknown: analyticsCount(data.unknown) }
  if (providerKeys.reduce((sum, key) => sum + counts[key], 0) !== active) throw new Error(invalid)
  return counts
}

function playerCounts(value: unknown) {
  const data = analyticsObject(value)
  const count = analyticsCount(data.count)
  const newPlayers = data.newPlayers === undefined ? null : analyticsCount(data.newPlayers)
  if (newPlayers !== null && newPlayers > count) throw new Error(invalid)
  return { count, newPlayers, providers: providers(data.providers, count) }
}

function sample(value: unknown) {
  const row = analyticsObject(value)
  const finishes = analyticsCount(row.value)
  const total = analyticsCount(row.total)
  if (finishes > total) throw new Error(invalid)
  return { value: finishes, total }
}

function launchSamples(value: unknown) {
  if (value === undefined) return null
  const data = analyticsObject(value)
  const firstDay = sample(data.firstDay)
  const nextDay = sample(data.nextDay)
  const daySeven = sample(data.daySeven)
  if (daySeven.total > nextDay.total || nextDay.total > firstDay.total) throw new Error(invalid)
  return { firstDay, nextDay, daySeven }
}

export function decodeActivity(value: unknown) {
  const row = analyticsObject(value)
  if (!Array.isArray(row.windows) || row.windows.length !== periods.length || typeof row.caveat !== 'string')
    throw new Error(invalid)
  const windows = row.windows.map(item => ({ days: analyticsCount(analyticsObject(item).days), ...playerCounts(item) }))
    .sort((a, b) => a.days - b.days)
  if (windows.some((item, index) => item.days !== periods[index])) throw new Error(invalid)
  const lastDay = row.lastDay === undefined ? null : { days: 1, ...playerCounts(row.lastDay) }
  return { windows, lastDay, caveat: row.caveat, launch: launchSamples(row.launch) }
}
export type PlayerReport = ReturnType<typeof decodeActivity>
export type PlayerWindow = PlayerReport['windows'][number]
