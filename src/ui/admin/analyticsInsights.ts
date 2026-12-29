/** Undefined rates remain distinct from a measured zero. */
export function analyticsRate(part: number, total: number) {
  return total ? `${(part / total * 100).toFixed(1)}%` : '—'
}

export function analyticsAverage(total: number, sample: number) {
  return sample ? (total / sample).toFixed(1) : '—'
}

const MILLISECONDS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60
const REPORT_GRACE_MINUTES = 15

// Hourly materialized reports may finish shortly after their scheduled tick.
export const HOURLY_REPORT_STALE_MS = (MINUTES_PER_HOUR + REPORT_GRACE_MINUTES) * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND

export function analyticsDuration(ms: number | null) {
  if (ms === null) return 'Unavailable'
  const seconds = Math.round(ms / MILLISECONDS_PER_SECOND)
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
  if (minutes >= MINUTES_PER_HOUR) return `${Math.floor(minutes / MINUTES_PER_HOUR)}h ${minutes % MINUTES_PER_HOUR}m`
  if (ms > 0 && seconds === 0) return '<1s'
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`
  return `${minutes}m ${seconds % SECONDS_PER_MINUTE}s`
}
