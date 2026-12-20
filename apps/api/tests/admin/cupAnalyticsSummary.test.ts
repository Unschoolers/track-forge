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
    participants: 4, finishers: 2, repeatPlayers: 1, completionIntents: 2,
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
