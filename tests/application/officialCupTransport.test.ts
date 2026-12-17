import { expect, it } from 'vitest'
import { decodeOfficialAttempt, officialRoundTicket } from '@/application/race/officialCupTransport'
import { personalHash } from '@/application/progression/cloudProgressWire'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
const week = WEEKLY_CUP_START + 14
const revision = 'a'.repeat(64)
const version = 'b'.repeat(64)
const attemptId = '11111111-1111-4111-8111-111111111111'
const track = createStarterTrack(asTrackId('official-event-' + 'c'.repeat(64)), 1)
const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision,
  snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [track.id] } }
const row = { week, revision, attemptId, physicsVersion: version, status: 'ready', roundCount: 1,
  roundTimesMs: [], remainingSessions: 48 }
it('accepts only the selected revision and bounded server receipt times', () => {
  expect(decodeOfficialAttempt({ protocol: 1, attempt: null }, configuration)).toBeNull()
  expect(decodeOfficialAttempt({ protocol: 1, attempt: row }, configuration)?.attemptId).toBe(attemptId)
  for (const change of [{ revision: version }, { roundTimesMs: [0] }, { remainingSessions: 49 }, { week: week + 7 }])
    expect(() => decodeOfficialAttempt({ protocol: 1, attempt: { ...row, ...change } }, configuration)).toThrow()
})
it('requires exact server-issued session setup and course digest before capture', async () => {
  const contentDigest = 'd'.repeat(64)
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
    revision: contentDigest, physicsVersion: version, issuedAt: 1, expiresAt: 900001,
    setup: { car: configuration.snapshot.car, laps: 1, seed: 1,
      cup: { attemptId, revision, roundIndex: 0, lighting: track.lighting, weather: 'clear' } } }
  const attempt = decodeOfficialAttempt({ protocol: 1, attempt: { ...row, status: 'issued', session } }, configuration)
  if (!attempt) throw new Error('Missing fixture attempt.')
  expect(await officialRoundTicket(attempt, configuration, track, contentDigest)).toEqual(session)
  await expect(officialRoundTicket(attempt, configuration, track, version)).rejects.toThrow()
  await expect(officialRoundTicket({ ...attempt, session: { ...session, setup: { ...session.setup, laps: 2 } } },
    configuration, track, contentDigest)).rejects.toThrow()
})
