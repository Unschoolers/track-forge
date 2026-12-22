import { expect, it } from 'vitest'
import { countReturningPlayers, summarizeCup, type CupAnalyticsEntry } from '../../src/admin/cupAnalyticsSummary.js'

const window = { week: 20815, startsAt: 1000, endsAt: 99_000, frozen: true, roundCount: 2 }
function entry(userId: string, overrides: Partial<CupAnalyticsEntry> = {}): CupAnalyticsEntry {
  return { userId, issued: false, completed: 0, abandoned: 0, abandoning: false, retired: false,
    issuedAt: 1000, receipts: [], ...overrides }
}

const first = { jobId: 'first', receipt: { timeMicros: 2_000_000 } }
const last = { jobId: 'last', receipt: { timeMicros: 3_000_000 } }

it('keeps player and generation counts distinct across restarts and completed rounds', () => {
  const current = summarizeCup(window, [
    entry('finisher', { completed: 1, receipts: [first, last] }),
    entry('abandoned', { issued: true, abandoning: true, receipts: [first] }),
    entry('unfinished', { issued: true }),
    entry('waiting-to-restart', { completed: 1 }),
    entry('never-issued'),
  ], 2, [{ id: 'last', userId: 'finisher', receivedAt: 8000 },
    { id: 'earlier-final', userId: 'finisher', receivedAt: 3000 }, { id: 'purged-1', userId: 'purged', receivedAt: 0 },
    { id: 'purged-2', userId: 'purged', receivedAt: 9500 }])

  expect(current.summary).toMatchObject({
    participants: 4, finishers: 2, repeatPlayers: 1, startedRuns: 5, completedRuns: 3, completionIntents: 2,
    meanRaceMs: 5000, meanElapsedMs: 7000, timedAttempts: 1, repeatTimingPlayers: 1, meanRepeatElapsedMs: 5000,
    rounds: [
      { issued: 5, verified: 4, abandoned: 0, unfinished: 1 },
      { issued: 4, verified: 3, abandoned: 1, unfinished: 0 },
    ],
  })
  expect(countReturningPlayers(current.owners, new Set(['finisher', 'other', 'never-issued']))).toBe(1)
  expect(JSON.stringify(current.summary)).not.toContain('finisher"')
})

it('leaves incomplete active sessions provisional and measures elapsed time only when a final proof is present', () => {
  const rows = [entry('active', { issued: true }), entry('complete', { receipts: [first, last] })]
  expect(summarizeCup({ ...window, frozen: false }, rows, 1, []).summary).toMatchObject({
    timedAttempts: 0, meanElapsedMs: null, rounds: [
      { issued: 2, verified: 1, abandoned: 0, unfinished: 0 },
      { issued: 1, verified: 1, abandoned: 0, unfinished: 0 },
    ],
  })
})

it('counts abandoned generations for repeats without inventing their round history', () => {
  const { owners, summary } = summarizeCup(window, [
    entry('one-abandoned', { abandoned: 1 }),
    entry('two-abandoned', { abandoned: 2 }),
    entry('abandoned-then-started', { abandoned: 1, issued: true }),
    entry('waiting-to-start', { completed: 1 }),
  ], 1, [])
  expect(owners).toEqual(new Set(['one-abandoned', 'two-abandoned', 'abandoned-then-started', 'waiting-to-start']))
  expect(summary).toMatchObject({
    participants: 4, finishers: 1, repeatPlayers: 2, startedRuns: 6, completedRuns: 1,
    rounds: [
      { issued: 2, verified: 1, abandoned: 0, unfinished: 1 },
      { issued: 1, verified: 1, abandoned: 0, unfinished: 0 },
    ],
  })
})

it('counts generations once even when a round session is replaced or a new slot has not started', () => {
  const { summary } = summarizeCup(window, [
    entry('repeat', { completed: 2, abandoned: 1, issued: true, receipts: [first, last] }),
    entry('waiting', { completed: 1 }),
    entry('active', { issued: true }),
    entry('empty'),
  ], 0, [])
  expect(summary).toMatchObject({ participants: 3, repeatPlayers: 1, startedRuns: 6, completedRuns: 4 })
})

it('counts early exits only on the issued round and excludes withdrawn attempts from exit counts', () => {
  const rows = [
    entry('quit-between-rounds', { abandoning: true, receipts: [first] }),
    entry('quit-round-one', { abandoning: true, issued: true }),
    entry('quit-round-two', { abandoning: true, issued: true, receipts: [first] }),
    entry('withdrawn', { retired: true, abandoning: true, issued: true, receipts: [first] }),
  ]
  expect(summarizeCup({ ...window, frozen: false, roundCount: 3 }, rows, 0, []).summary.rounds).toEqual([
    { issued: 4, verified: 3, abandoned: 1, unfinished: 0 },
    { issued: 2, verified: 0, abandoned: 1, unfinished: 0 },
    { issued: 0, verified: 0, abandoned: 0, unfinished: 0 },
  ])
  expect(summarizeCup({ ...window, roundCount: 3 }, rows, 0, []).summary.rounds
    .map(round => round.unfinished)).toEqual([0, 0, 0])
})

it('keeps race-duration and elapsed samples independent when a final timestamp precedes its start', () => {
  const short = { jobId: 'short', receipt: { timeMicros: 2_500_000 } }
  const long = { jobId: 'long', receipt: { timeMicros: 6_500_000 } }
  const { summary } = summarizeCup(window, [
    entry('clock-skew', { issuedAt: 3000, receipts: [first, short] }),
    entry('timed', { issuedAt: 6000, receipts: [first, long] }),
    entry('archive-only', { completed: 1 }),
  ], 3, [
    { id: short.jobId, userId: 'clock-skew', receivedAt: 2999 },
    { id: long.jobId, userId: 'timed', receivedAt: 15_000 },
  ])
  expect(summary).toMatchObject({ finishers: 3, meanRaceMs: 6500, meanElapsedMs: 9000, timedAttempts: 1,
    meanRepeatElapsedMs: null, repeatTimingPlayers: 0 })
})

it('weights repeat timing once per driver and takes timestamp extrema regardless of feed order', () => {
  const { summary } = summarizeCup(window, [
    entry('three-runs', { completed: 3 }),
    entry('two-runs', { completed: 2 }),
    entry('one-run', { completed: 1 }),
  ], 3, [
    { id: 'a-latest', userId: 'three-runs', receivedAt: 11_500 },
    { id: 'b-earliest', userId: 'two-runs', receivedAt: 4000 },
    { id: 'c-only', userId: 'one-run', receivedAt: 9000 },
    { id: 'a-earliest', userId: 'three-runs', receivedAt: 1500 },
    { id: 'a-middle', userId: 'three-runs', receivedAt: 3500 },
    { id: 'b-latest', userId: 'two-runs', receivedAt: 8000 },
  ])
  expect(summary).toMatchObject({ repeatPlayers: 2, repeatTimingPlayers: 2, meanRepeatElapsedMs: 7000,
    meanElapsedMs: null, meanRaceMs: null })
})
