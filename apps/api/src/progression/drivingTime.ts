export const DRIVING_MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const BUFFER_MINUTES = 11
const RETAINED_DAYS = 31
const MINUTE_FIELD_COUNT = 2

export interface DrivingMinute { minute: number; ms: number }
export interface DrivingDay { day: number; ms: number }
export interface DrivingTime {
  id: 'driving-time'
  kind: 'driving-time'
  userId: string
  days: DrivingDay[]
  minutes: DrivingMinute[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function minuteDay(minute: number) { return Math.floor(minute * DRIVING_MINUTE_MS / DAY_MS) }
function currentMinute(now: number) { return Math.floor(now / DRIVING_MINUTE_MS) }

export function decodeDrivingMinutes(body: Record<string, unknown>, now: number): DrivingMinute[] {
  const current = currentMinute(now)
  if (!integer(now, 0, Number.MAX_SAFE_INTEGER) || Object.keys(body).length !== 1 ||
      !Array.isArray(body.minutes) || !body.minutes.length || body.minutes.length > BUFFER_MINUTES)
    throw new Error('Invalid driving time.')
  const seen = new Set<number>()
  return body.minutes.map((row: unknown) => {
    if (!record(row) || Object.keys(row).length !== MINUTE_FIELD_COUNT ||
        !integer(row.minute, Math.max(0, current - BUFFER_MINUTES + 1), current) ||
        !integer(row.ms, 1, DRIVING_MINUTE_MS) || seen.has(row.minute))
      throw new Error('Invalid driving minute.')
    seen.add(row.minute)
    return { minute: row.minute, ms: row.ms }
  })
}

/** Reject malformed storage before applying deltas. Older accounts have no document. */
export function decodeDrivingTime(value: unknown, userId: string, now: number): DrivingTime {
  if (!record(value) || value.id !== 'driving-time' || value.kind !== 'driving-time' || value.userId !== userId ||
      !Array.isArray(value.days) || value.days.length > RETAINED_DAYS ||
      !Array.isArray(value.minutes) || value.minutes.length > BUFFER_MINUTES)
    throw new Error('Invalid stored driving time.')
  const today = Math.floor(now / DAY_MS)
  const current = currentMinute(now)
  const days = decodeDays(value.days, today)
  const minutes = decodeStoredMinutes(value.minutes, current)
  for (const day of new Set(minutes.map(row => minuteDay(row.minute)))) {
    const buffered = minutes.filter(row => minuteDay(row.minute) === day).reduce((sum, row) => sum + row.ms, 0)
    if ((days.find(row => row.day === day)?.ms ?? 0) < buffered)
      throw new Error('Invalid driving time totals.')
  }
  return { id: 'driving-time', kind: 'driving-time', userId, days, minutes }
}

function decodeDays(value: unknown[], today: number): DrivingDay[] {
  const seen = new Set<number>()
  return value.map(row => {
    if (!record(row) || !integer(row.day, 0, today) ||
        !integer(row.ms, 1, DAY_MS) || seen.has(row.day)) throw new Error('Invalid driving day.')
    seen.add(row.day)
    return { day: row.day, ms: row.ms }
  })
}

function decodeStoredMinutes(value: unknown[], current: number): DrivingMinute[] {
  const seen = new Set<number>()
  return value.map(row => {
    // Old buffered minutes can age out between submissions. They are pruned on write.
    if (!record(row) || !integer(row.minute, 0, current) || !integer(row.ms, 1, DRIVING_MINUTE_MS) ||
        seen.has(row.minute)) throw new Error('Invalid stored driving minute.')
    seen.add(row.minute)
    return { minute: row.minute, ms: row.ms }
  })
}

/** Minute maxima make retries, reordered batches and overlapping devices idempotent. */
export function mergeDrivingTime(userId: string, stored: DrivingTime | null, input: readonly DrivingMinute[], now: number): DrivingTime {
  const today = Math.floor(now / DAY_MS)
  const cutoff = currentMinute(now) - BUFFER_MINUTES + 1
  const days = new Map((stored?.days ?? []).filter(row => row.day >= today - RETAINED_DAYS + 1).map(row => [row.day, row.ms]))
  const minutes = new Map((stored?.minutes ?? []).filter(row => row.minute >= cutoff).map(row => [row.minute, row.ms]))
  for (const row of input) {
    const prior = minutes.get(row.minute) ?? 0
    if (row.ms <= prior) continue
    const day = minuteDay(row.minute)
    days.set(day, (days.get(day) ?? 0) + row.ms - prior)
    minutes.set(row.minute, row.ms)
  }
  return { id: 'driving-time', kind: 'driving-time', userId,
    days: [...days].sort(([a], [b]) => a - b).map(([day, ms]) => ({ day, ms })),
    minutes: [...minutes].sort(([a], [b]) => a - b).map(([minute, ms]) => ({ minute, ms })) }
}
