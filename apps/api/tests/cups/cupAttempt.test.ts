import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupAttempt, cupRoundAuthorization, requireSameAttemptTuning } from '../../src/cups/cupAttempt.js'
import { cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { issueOrderedCupSession, newOrderedCupAttempt } from '../../src/cups/cupOrderedAttempt.js'
import { newCupProofAdmission } from '../../src/cups/cupProofAdmissionStore.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import { digest } from '../../src/tracks/trackBackup.js'

function course(name: string, routeKind = 'circuit') {
  const trackId = `official-event-${digest(name)}`
  const content = JSON.stringify({ id: trackId, origin: 'seeded', lighting: 'day', routeKind })
  return { trackId, content, contentDigest: digest(content) }
}
const courses = [course('first'), course('second', 'point-to-point')]
const snapshot = { ...weeklyCup(WEEKLY_CUP_START + 14), trackIds: courses.map(item => item.trackId),
  roundSettings: [{ laps: 5, lighting: 'night', weather: 'snowstorm' }, { laps: 1, lighting: 'day', weather: 'clear' }] as const }
function configuration(value: WeeklyCupConfiguration['snapshot'] = snapshot): WeeklyCupConfiguration {
  return { schemaVersion: 1, source: 'published', revision: cupSnapshotRevision(value), snapshot: value }
}
const now = snapshot.startsAt + 1000
const source = { userId: '111', configuration: configuration(), courses, physicsVersion: digest('physics'), now }
const context = { userId: source.userId, roundIndex: 0, activeWeek: snapshot.week,
  activeRevision: source.configuration.revision, physicsVersion: source.physicsVersion, now }
const playerTuning = { revision: TUNED_CUP_TUNING_REVISION,
  allocation: { speed: 6, acceleration: 5, handling: 5, braking: 4, offroad: 5 } }

it('binds the ordered frozen course, featured car, settings and physics to an attempt', () => {
  const attempt = createCupAttempt(source)
  expect(attempt).toMatchObject({ userId: '111', week: snapshot.week, revision: source.configuration.revision,
    car: snapshot.car, issuedAt: now, endsAt: snapshot.endsAt, physicsVersion: source.physicsVersion })
  expect(Object.isFrozen(attempt.rounds[0]?.settings)).toBe(true)
  const first = cupRoundAuthorization(attempt, context)
  expect(first).toEqual({ trackId: digest(JSON.stringify(['weekly-cup-course', courses[0]?.trackId])),
    revision: courses[0]?.contentDigest,
    race: { car: snapshot.car, laps: 5, cup: { attemptId: attempt.id, revision: attempt.revision,
      roundIndex: 0, lighting: 'night', weather: 'snowstorm' } } })
  const second = cupRoundAuthorization(attempt, { ...context, roundIndex: 1 })
  expect(second.revision).toBe(courses[1]?.contentDigest)
  expect(second.race).toMatchObject({ laps: 1, cup: { roundIndex: 1, lighting: 'day', weather: 'clear' } })
  expect(createCupAttempt(source).id).not.toBe(attempt.id)
})

it('rejects mismatched manifests, frozen bytes and round ordering before creating an attempt', () => {
  const first = courses[0]
  if (!first) throw new Error('Missing fixture.')
  expect(() => createCupAttempt({ ...source, courses: [...courses].reverse() })).toThrow('identity')
  expect(() => createCupAttempt({ ...source, courses: [{ ...first, content: `${first.content} ` }, ...courses.slice(1)] })).toThrow('identity')
  expect(() => createCupAttempt({ ...source, configuration: { ...source.configuration, revision: digest('stale') } })).toThrow('source')
  expect(() => createCupAttempt({ ...source, configuration: { ...source.configuration, source: 'bundled' } })).toThrow('source')
  expect(() => createCupAttempt({ ...source, now: snapshot.endsAt })).toThrow('not active')
})

it('rejects wrong owners, stale selections, changed physics and invalid round indices', () => {
  const attempt = createCupAttempt(source)
  for (const change of [{ userId: '222' }, { activeWeek: snapshot.week + 7 },
    { activeRevision: digest('changed') }, { physicsVersion: digest('new build') }, { now: now - 1 }, { now: snapshot.endsAt }]) {
    expect(() => cupRoundAuthorization(attempt, { ...context, ...change })).toThrow('no longer authorized')
  }
  for (const roundIndex of [-1, 0.5, 2, NaN]) {
    expect(() => cupRoundAuthorization(attempt, { ...context, roundIndex })).toThrow('round index')
  }
})

it('honors the effective competition window instead of only the nominal week', () => {
  const early = snapshot.startsAt - 60_000
  const adjusted = { ...source.configuration, effectiveWindow: { startsAt: early, endsAt: snapshot.endsAt } }
  const attempt = createCupAttempt({ ...source, configuration: adjusted, now: early })
  expect(attempt.issuedAt).toBe(early)
  expect(cupRoundAuthorization(attempt, { ...context, now: early }).race.cup?.revision).toBe(attempt.revision)
})

it('rejects multi-lap stages even when the frozen manifest is otherwise valid', () => {
  const changed = { ...snapshot, roundSettings: [snapshot.roundSettings[0],
    { ...snapshot.roundSettings[1], laps: 5 as const }] as const }
  expect(() => createCupAttempt({ ...source, configuration: configuration(changed) })).toThrow('lap count')
})

it('accepts persistent guest player IDs and rejects malformed IDs', () => {
  const userId = `guest_${'a'.repeat(32)}`
  const attempt = createCupAttempt({ ...source, userId })
  expect(attempt.userId).toBe(userId)
  expect(cupRoundAuthorization(attempt, { ...context, userId }).race.cup?.attemptId).toBe(attempt.id)
  expect(() => createCupAttempt({ ...source, userId: 'guest_bad' })).toThrow('source')
})

it('requires a valid tuned allocation only on a tuned manifest and copies it into every round', () => {
  const tuned = configuration({ ...snapshot, scoring: TUNED_CUP_SCORING })
  const requested = { ...playerTuning, allocation: { ...playerTuning.allocation } }
  expect(() => createCupAttempt({ ...source, configuration: tuned })).toThrow('valid Cup tuning')
  expect(() => createCupAttempt({ ...source, configuration: tuned, playerTuning: { ...requested,
    allocation: { ...requested.allocation, braking: 10 } } })).toThrow('valid Cup tuning')
  expect(() => createCupAttempt({ ...source, configuration: tuned, playerTuning: { ...requested, revision: 'garage-v4' } })).toThrow('valid Cup tuning')
  const stock = configuration({ ...snapshot, scoring: VERIFIED_CUP_SCORING })
  expect(() => createCupAttempt({ ...source, configuration: stock, playerTuning: requested })).toThrow('stock performance')
  expect(createCupAttempt({ ...source, configuration: stock })).not.toHaveProperty('playerTuning')
  const attempt = createCupAttempt({ ...source, configuration: tuned, playerTuning: requested })
  requested.allocation.speed = 5
  expect(attempt.playerTuning).toEqual(playerTuning)
  expect(Object.isFrozen(attempt.playerTuning?.allocation)).toBe(true)
  for (const roundIndex of [0, 1]) {
    const race = cupRoundAuthorization(attempt, { ...context, activeRevision: tuned.revision, roundIndex }).race
    expect(race.car).toBe(snapshot.car)
    expect(race.playerTuning).toEqual(playerTuning)
  }
  expect(() => requireSameAttemptTuning(attempt)).not.toThrow()
  expect(() => requireSameAttemptTuning(attempt, playerTuning)).not.toThrow()
  expect(() => requireSameAttemptTuning(attempt, requested)).toThrow('locked for the current run')
})

it('rejects a different tuning in ordered issuance and proof admission before a receipt can exist', () => {
  const tuned = configuration({ ...snapshot, scoring: TUNED_CUP_SCORING })
  const attempt = createCupAttempt({ ...source, configuration: tuned, playerTuning })
  const authorized = cupRoundAuthorization(attempt, { ...context, activeRevision: tuned.revision })
  const session: RaceProofSession = { sessionId: '11111111-1111-4111-8111-111111111111', userId: attempt.userId,
    trackId: authorized.trackId, revision: authorized.revision, physicsVersion: attempt.physicsVersion,
    issuedAt: now, expiresAt: now + 900_000, setup: { ...authorized.race, seed: 1 } }
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
  const row = newOrderedCupAttempt(attempt)
  expect(issueOrderedCupSession(row, session, now).session).toEqual(session)
  expect(newCupProofAdmission({ attempt, session, raw, receivedAt: now + 1000 }).session.setup.playerTuning).toEqual(playerTuning)
  const wrong = { ...session, setup: { ...session.setup, playerTuning: { ...playerTuning,
    allocation: { ...playerTuning.allocation, speed: 5 } } } }
  expect(() => issueOrderedCupSession(row, wrong, now)).toThrow('Invalid stored official Cup attempt')
  expect(() => newCupProofAdmission({ attempt, session: wrong, raw, receivedAt: now + 1000 })).toThrow('differs from the official Cup attempt')
})
