import type { CupAnalyticsSummary } from '../../../../src/domain/race/cupAnalytics.js'

const MICROS_PER_MILLISECOND = 1000

export interface CupFinalAdmission {
  readonly id: string
  readonly userId: string
  readonly receivedAt: number
}

export interface CupAnalyticsEntry {
  readonly userId: string
  readonly issued: boolean
  readonly completed: number
  readonly abandoned: number
  readonly abandoning: boolean
  readonly retired: boolean
  readonly issuedAt: number
  readonly receipts: readonly { jobId: string; receipt: { timeMicros: number } }[]
}

interface CupAnalyticsWindow {
  readonly week: number
  readonly startsAt: number
  readonly endsAt: number
  readonly frozen: boolean
  readonly roundCount: number
}

function enteredCurrent(entry: CupAnalyticsEntry) {
  return entry.issued || entry.receipts.length > 0
}

function entered(entry: CupAnalyticsEntry) {
  return enteredCurrent(entry) || entry.completed > 0 || entry.abandoned > 0
}

export function summarizeCup(window: CupAnalyticsWindow, entries: readonly CupAnalyticsEntry[],
  completionIntents: number, finalAdmissions: readonly CupFinalAdmission[]) {
  const owners = new Set<string>()
  const finalAdmissionTimes = new Map(finalAdmissions.map(item => [item.id, item.receivedAt]))
  const rounds = Array.from({ length: window.roundCount }, () => ({ issued: 0, verified: 0, abandoned: 0, unfinished: 0 }))
  let finishers = 0
  let repeatPlayers = 0
  let startedRuns = 0
  let completedRuns = 0
  let raceMicros = 0
  let elapsedMs = 0
  let latestFinishes = 0
  let timedAttempts = 0
  for (const entry of entries) {
    if (!entered(entry)) continue
    owners.add(entry.userId)
    const completedRounds = entry.receipts.length
    const finished = completedRounds === rounds.length
    if (finished || entry.completed > 0) finishers++
    const starts = entry.completed + entry.abandoned + Number(enteredCurrent(entry))
    startedRuns += starts
    completedRuns += entry.completed + Number(finished)
    if (starts > 1) repeatPlayers++
    tallyRounds(rounds, entry, window.frozen)
    if (!finished) continue
    latestFinishes++
    raceMicros += entry.receipts.reduce((total, item) => total + item.receipt.timeMicros, 0)
    const final = entry.receipts.at(-1)
    const last = final && finalAdmissionTimes.get(final.jobId)
    if (last === undefined || last < entry.issuedAt) continue
    timedAttempts++
    elapsedMs += last - entry.issuedAt
  }
  const summary: CupAnalyticsSummary = {
    week: window.week, startsAt: window.startsAt, endsAt: window.endsAt, frozen: window.frozen,
    participants: owners.size, finishers, repeatPlayers, startedRuns, completedRuns, completionIntents, rounds, timedAttempts,
    ...repeatTiming(owners, finalAdmissions),
    meanRaceMs: latestFinishes ? Math.round(raceMicros / latestFinishes / MICROS_PER_MILLISECOND) : null,
    meanElapsedMs: timedAttempts ? Math.round(elapsedMs / timedAttempts) : null,
  }
  return { summary, owners }
}

function tallyRounds(rounds: { issued: number; verified: number; abandoned: number; unfinished: number }[],
  entry: CupAnalyticsEntry, frozen: boolean) {
  for (const round of rounds) {
    round.issued += entry.completed
    round.verified += entry.completed
  }
  for (const round of rounds.slice(0, entry.receipts.length)) {
    round.issued++
    round.verified++
  }
  const next = rounds[entry.receipts.length]
  if (!next || !entry.issued) return
  next.issued++
  if (entry.abandoning && !entry.retired) next.abandoned++
  if (frozen && !entry.abandoning && !entry.retired) next.unfinished++
}

export function countReturningPlayers(current: ReadonlySet<string>, previous: ReadonlySet<string>) {
  let count = 0
  for (const id of current) if (previous.has(id)) count++
  return count
}

function repeatTiming(owners: ReadonlySet<string>, finals: readonly CupFinalAdmission[]) {
  const ranges = new Map<string, { first: number; last: number; runs: number }>()
  for (const final of finals) {
    if (!owners.has(final.userId)) continue
    const range = ranges.get(final.userId)
    if (!range) {
      ranges.set(final.userId, { first: final.receivedAt, last: final.receivedAt, runs: 1 })
      continue
    }
    range.first = Math.min(range.first, final.receivedAt)
    range.last = Math.max(range.last, final.receivedAt)
    range.runs++
  }
  let repeatTimingPlayers = 0
  let elapsed = 0
  for (const range of ranges.values()) {
    if (range.runs < 2) continue
    repeatTimingPlayers++
    elapsed += range.last - range.first
  }
  return { repeatTimingPlayers, meanRepeatElapsedMs: repeatTimingPlayers ? Math.round(elapsed / repeatTimingPlayers) : null }
}
