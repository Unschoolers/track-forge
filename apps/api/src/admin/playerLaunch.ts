const DAY_MS = 24 * 60 * 60 * 1000
const LOOKBACK_DAYS = 30
const WINDOWS = {
  firstDay: { start: 0, end: DAY_MS },
  nextDay: { start: DAY_MS, end: 2 * DAY_MS },
  daySeven: { start: 7 * DAY_MS, end: 8 * DAY_MS },
} as const
type Window = keyof typeof WINDOWS
export type RaceMilestones = Readonly<Record<Window, boolean>>
const WINDOW_KEYS = Object.keys(WINDOWS) as Window[]

export function emptyRaceMilestones(): RaceMilestones {
  return { firstDay: false, nextDay: false, daySeven: false }
}

/** Missing or malformed tracking cannot establish a negative observation. */
export function readRaceMilestones(value: unknown): RaceMilestones | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const flags = value as Record<string, unknown>
  if (typeof flags.firstDay !== 'boolean' || typeof flags.nextDay !== 'boolean' || typeof flags.daySeven !== 'boolean') return
  return { firstDay: flags.firstDay, nextDay: flags.nextDay, daySeven: flags.daySeven }
}

export function markRaceMilestone(flags: RaceMilestones, firstSyncedAt: number, now: number): RaceMilestones {
  if (!Number.isSafeInteger(firstSyncedAt) || firstSyncedAt < 0 || !Number.isSafeInteger(now)) return flags
  const elapsed = now - firstSyncedAt
  const next = { ...flags }
  for (const key of WINDOW_KEYS) {
    const { start, end } = WINDOWS[key]
    if (elapsed >= start && elapsed < end) next[key] = true
  }
  return next
}

type LaunchPlayer = {
  readonly firstSyncedAt?: number
  readonly raceMilestones?: RaceMilestones
}
type Sample = { value: number; total: number }

/** Each window includes only fully observed profiles in its numerator and denominator. */
export function playerLaunch(activity: readonly LaunchPlayer[], now: number) {
  const samples: Record<Window, Sample> = {
    firstDay: { value: 0, total: 0 }, nextDay: { value: 0, total: 0 }, daySeven: { value: 0, total: 0 },
  }
  for (const player of activity) {
    const first = player.firstSyncedAt
    const flags = readRaceMilestones(player.raceMilestones)
    if (!Number.isSafeInteger(first) || first === undefined || first < 0 || first > now || !flags) continue
    const elapsed = now - first
    if (elapsed > LOOKBACK_DAYS * DAY_MS) continue
    for (const key of WINDOW_KEYS) {
      if (elapsed < WINDOWS[key].end) continue
      samples[key].total++
      if (flags[key]) samples[key].value++
    }
  }
  return samples
}
