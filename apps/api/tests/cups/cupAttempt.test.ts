import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import type { WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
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
