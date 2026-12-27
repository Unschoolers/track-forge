import { expect, it } from 'vitest'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import type { CupAttempt } from '../../src/cups/cupAttempt.js'
import { decodeCupAttemptCommand } from '../../src/cups/cupAttemptCommand.js'
import { issueRehearsalCupRound, recordRehearsalCupRound, rehearsalCupView, type RehearsalCupAttempt } from '../../src/cups/rehearsalCupAttempt.js'
import { digest } from '../../src/tracks/trackBackup.js'

const id = '00000000-0000-4000-8000-000000000001'
const sessionId = '00000000-0000-4000-8000-000000000002'
const revision = digest('manifest')
const attempt: CupAttempt = { id, userId: '111', week: 20815, revision, physicsVersion: digest('physics'),
  car: 'blue', issuedAt: 1000, endsAt: 100_000, rounds: [
    { courseId: `official-event-${digest('course')}`, contentDigest: digest('course'),
      settings: { laps: 1, lighting: 'day', weather: 'clear' } },
    { courseId: `official-event-${digest('second')}`, contentDigest: digest('second'),
      settings: { laps: 1, lighting: 'night', weather: 'snowstorm' } },
  ] }
const row: RehearsalCupAttempt = { attempt, rounds: [], issuedCount: 0, restartsUsed: 0 }
const session: RaceProofSession = { sessionId, userId: '111', trackId: digest('track'), revision: digest('course'),
  physicsVersion: attempt.physicsVersion, issuedAt: 2000, expiresAt: 902_000,
  setup: { car: 'blue', laps: 1, seed: 42,
    cup: { attemptId: id, revision, roundIndex: 0, lighting: 'day', weather: 'clear' } } }

it('validates the shared official Cup command shape and rejects extra authority', () => {
  const command = { protocol: 1, action: 'issue', week: 20815, revision }
  expect(decodeCupAttemptCommand(command)).toEqual({ action: 'issue', week: 20815, revision })
  expect(() => decodeCupAttemptCommand({ ...command, userId: '222' })).toThrow()
  expect(() => decodeCupAttemptCommand({ ...command, protocol: 2 })).toThrow()
  expect(() => decodeCupAttemptCommand({ ...command, action: 'submit', sessionId, raw: 1 })).toThrow()
})

it('issues one ordered session and exposes only the public session fields', () => {
  const issued = issueRehearsalCupRound(row, session, 2000)
  expect(issued.issuedCount).toBe(1)
  expect(issueRehearsalCupRound(issued, session, 2001)).toBe(issued)
  expect(rehearsalCupView(issued, 2001)).toMatchObject({ status: 'issued', roundTimesMs: [], session: { sessionId } })
  expect(rehearsalCupView(issued, 2001)?.session).not.toHaveProperty('userId')
  expect(() => issueRehearsalCupRound(row, { ...session, userId: '222' }, 2000)).toThrow()
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing Cup fixture.')
  expect(() => issueRehearsalCupRound(row, { ...session, setup: { ...session.setup,
    cup: { ...cup, roundIndex: 1 } } }, 2000)).toThrow()
})

it('records a verified round once, rejecting changed proofs and stale sessions', () => {
  const issued = issueRehearsalCupRound(row, session, 2000)
  const round = { sessionId, fingerprint: digest('controls'), timeMicros: 12_345_000 }
  const saved = recordRehearsalCupRound(issued, round, 3000)
  expect(rehearsalCupView(saved, 3000)).toMatchObject({ status: 'ready', roundTimesMs: [12345] })
  expect(recordRehearsalCupRound(saved, round, 4000)).toBe(saved)
  expect(() => recordRehearsalCupRound(saved, { ...round, fingerprint: digest('other') }, 4000)).toThrow()
  expect(() => recordRehearsalCupRound(issued, { ...round, sessionId: 'other' }, 3000)).toThrow()
  expect(() => recordRehearsalCupRound(issued, round, attempt.endsAt)).toThrow()
  expect(() => recordRehearsalCupRound({ ...issued, abandoned: true }, round, 3000)).toThrow()
})

it('bounds round replacements and refuses an expired attempt', () => {
  const issued = issueRehearsalCupRound(row, session, 2000)
  const replacement = { ...session, sessionId: '00000000-0000-4000-8000-000000000003', issuedAt: 3000 }
  const next = issueRehearsalCupRound(issued, replacement, 3000, sessionId)
  expect(next.restartsUsed).toBe(1)
  expect(issueRehearsalCupRound(next, replacement, 3001, sessionId)).toBe(next)
  expect(() => issueRehearsalCupRound({ ...issued, restartsUsed: 5, issuedCount: 6 }, replacement, 3000, sessionId)).toThrow()
  expect(() => issueRehearsalCupRound(row, session, attempt.endsAt)).toThrow()
})
