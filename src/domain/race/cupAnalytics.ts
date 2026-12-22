export interface CupAnalyticsRound {
  readonly issued: number
  readonly verified: number
  readonly abandoned: number
  readonly unfinished: number
}

export interface CupAnalyticsSummary {
  readonly week: number
  readonly startsAt: number
  readonly endsAt: number
  readonly frozen: boolean
  readonly participants: number
  readonly finishers: number
  readonly repeatPlayers: number
  /** Optional on snapshots produced before run totals were recorded. */
  readonly startedRuns?: number
  readonly completedRuns?: number
  readonly completionIntents: number
  readonly meanRaceMs: number | null
  readonly meanElapsedMs: number | null
  readonly timedAttempts: number
  readonly repeatTimingPlayers: number
  readonly meanRepeatElapsedMs: number | null
  readonly rounds: readonly CupAnalyticsRound[]
}

export interface CupAnalyticsReport {
  readonly report: 'cup'
  readonly caughtUpAt: number | null
  readonly current: CupAnalyticsSummary | null
  readonly previous: CupAnalyticsSummary | null
  readonly returningPlayers: number | null
  readonly limited: boolean
}
