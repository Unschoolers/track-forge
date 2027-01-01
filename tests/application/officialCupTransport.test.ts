import { expect, it } from 'vitest'
import { decodeOfficialAttempt, decodeOfficialSubmission, officialRoundTicket } from '@/application/race/officialCupTransport'
import { personalHash } from '@/application/progression/cloudProgressWire'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
const week = WEEKLY_CUP_START + 14
const revision = 'a'.repeat(64)
const version = 'b'.repeat(64)
const attemptId = '11111111-1111-4111-8111-111111111111'
const track = createStarterTrack(asTrackId(`official-event-${'c'.repeat(64)}`), 1)
const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision,
  snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [track.id] } }
const row = { week, revision, attemptId, physicsVersion: version, status: 'ready', roundCount: 1,
  roundTimesMs: [], remainingSessions: 48, remainingStarts: 9, remainingRestarts: 5, roundRestartRequired: false }
it('accepts only the selected revision and bounded server receipt times', () => {
  expect(decodeOfficialAttempt({ protocol: 1, attempt: null }, configuration)).toBeNull()
  expect(decodeOfficialAttempt({ protocol: 1, attempt: row }, configuration)?.attemptId).toBe(attemptId)
  expect(decodeOfficialAttempt({ protocol: 1, attempt: { ...row, remainingStarts: 0 } }, configuration)?.remainingStarts).toBe(0)
  for (const change of [{ revision: version }, { roundTimesMs: [0] }, { remainingSessions: 49 }, { remainingRestarts: 6 },
    { remainingRestarts: -1 }, { week: week + 7 }, { remainingStarts: 10 }, { remainingStarts: -1 }, { remainingStarts: 1.5 },
    { remainingStarts: undefined }])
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

it('binds submission status and time to the exact attempt and issued session', async () => {
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
    revision: version, physicsVersion: version, issuedAt: 1, expiresAt: 900001,
    setup: { car: configuration.snapshot.car, laps: 1, seed: 1,
      cup: { attemptId, revision, roundIndex: 0, lighting: track.lighting, weather: 'clear' } } }
  const attempt = decodeOfficialAttempt({ protocol: 1, attempt: { ...row, status: 'issued', session } }, configuration)
  if (!attempt) throw new Error('Missing fixture attempt.')
  const ticket = await officialRoundTicket(attempt, configuration, track, version)
  const complete = { ...row, status: 'complete', roundTimesMs: [1234] }
  const submission = { sessionId: attemptId, status: 'verified', timeMs: 1234 }
  const response = { protocol: 1, attempt: complete, submission }
  expect(decodeOfficialSubmission(response, configuration, ticket)).toMatchObject({ status: 'verified', timeMs: 1234 })
  expect(decodeOfficialSubmission({ ...response, submission: { ...submission, status: 'pending' } }, configuration, ticket).status).toBe('pending')
  expect(() => decodeOfficialSubmission({ ...response, attempt: { ...complete, attemptId: '22222222-2222-4222-8222-222222222222' } }, configuration, ticket)).toThrow('attempt changed')
  expect(() => decodeOfficialSubmission({ ...response, submission: { ...submission, sessionId: 'wrong' } }, configuration, ticket)).toThrow('identity')
  expect(() => decodeOfficialSubmission({ ...response, submission: { ...submission, timeMs: 999 } }, configuration, ticket)).toThrow('time differs')
})

it('requires a frozen build for the tuned Cup and rejects ticket or submission build drift', async () => {
  const tuned = { ...configuration, snapshot: { ...configuration.snapshot, scoring: TUNED_CUP_SCORING } }
  const playerTuning = { revision: TUNED_CUP_TUNING_REVISION, allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 7, acceleration: 3 } }
  const otherTuning = { ...playerTuning, allocation: DEFAULT_PLAYER_BUILDS.blue }
  const contentDigest = 'd'.repeat(64)
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
    revision: contentDigest, physicsVersion: version, issuedAt: 1, expiresAt: 900001,
    setup: { car: configuration.snapshot.car, laps: 1, seed: 1, playerTuning,
      cup: { attemptId, revision, roundIndex: 0, lighting: track.lighting, weather: 'clear' } } }
  expect(() => decodeOfficialAttempt({ protocol: 1, attempt: row }, tuned)).toThrow('build')
  expect(() => decodeOfficialAttempt({ protocol: 1, attempt: { ...row, playerTuning: { ...playerTuning, revision: 'garage-v4' } } }, tuned)).toThrow('build')
  expect(() => decodeOfficialAttempt({ protocol: 1, attempt: { ...row, playerTuning } }, configuration)).toThrow('build')
  const attempt = decodeOfficialAttempt({ protocol: 1, attempt: { ...row, status: 'issued', session, playerTuning } }, tuned)
  if (!attempt) throw new Error('Missing fixture attempt.')
  const ticket = await officialRoundTicket(attempt, tuned, track, contentDigest)
  expect(ticket.setup.playerTuning).toEqual(playerTuning)
  await expect(officialRoundTicket({ ...attempt, playerTuning: otherTuning }, tuned, track, contentDigest)).rejects.toThrow()
  expect(() => decodeOfficialSubmission({ protocol: 1, attempt: { ...row, status: 'complete',
    roundTimesMs: [1234], playerTuning: otherTuning }, submission: { sessionId: attemptId, timeMs: 1234, status: 'verified' } }, tuned, ticket)).toThrow('attempt changed')
})

it('binds the mixed Drift deadline and verified score to the selected attempt and issued ticket', async () => {
  const calibration = { raceMicros: 10_000_000, driftPoints: 500, driftSeconds: 35 }
  const mixed: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot, scoring: MIXED_CUP_SCORING,
    calibration, trackIds: [`official-event-${'d'.repeat(64)}`, track.id] } }
  const cup = { attemptId, revision, roundIndex: 1, lighting: track.lighting, weather: 'clear', driftSeconds: 35 }
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
    revision: version, physicsVersion: version, issuedAt: 1, expiresAt: 900001,
    setup: { car: mixed.snapshot.car, laps: 1, seed: 1, cup } }
  const race = { kind: 'race', timeMicros: 12_430_000 }
  const issued = { ...row, scoring: MIXED_CUP_SCORING, status: 'issued', roundCount: 2, roundTimesMs: [12_430],
    mixedRoundResults: [race], session }
  const attempt = decodeOfficialAttempt({ protocol: 1, attempt: issued }, mixed)
  if (!attempt) throw new Error('Missing fixture attempt.')
  const ticket = await officialRoundTicket(attempt, mixed, track, version)
  await expect(officialRoundTicket({ ...attempt, session: { ...session, setup: { ...session.setup, cup: { ...cup, driftSeconds: 36 } } } },
    mixed, track, version)).rejects.toThrow('frozen course')
  const result = { kind: 'drift', score: 0 }
  const complete = { ...issued, status: 'complete', roundTimesMs: [12_430, 22_120], mixedRoundResults: [race, result] }
  const submission = { sessionId: attemptId, status: 'verified', timeMs: 22_120, result }
  expect(decodeOfficialSubmission({ protocol: 1, attempt: complete, submission }, mixed, ticket)).toMatchObject({ result })
  expect(() => decodeOfficialSubmission({ protocol: 1, attempt: complete, submission: { ...submission, result: { ...result, score: 20 } } },
    mixed, ticket)).toThrow('result differs')
})

it('binds configured Drift lighting and weather to the official ticket', async () => {
  const lineup: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot, scoring: LINEUP_CUP_SCORING,
    roundSettings: [{ laps: 1, lighting: 'night', weather: 'thunderstorm' }],
    calibration: { rounds: [{ kind: 'drift', driftPoints: 500, driftSeconds: 35 }] } } }
  const cup = { attemptId, revision, roundIndex: 0, lighting: 'night', weather: 'thunderstorm', driftSeconds: 35 }
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
    revision: version, physicsVersion: version, issuedAt: 1, expiresAt: 900001,
    setup: { car: lineup.snapshot.car, laps: 1, seed: 1, cup } }
  const attempt = decodeOfficialAttempt({ protocol: 1, attempt: { ...row, scoring: LINEUP_CUP_SCORING,
    status: 'issued', mixedRoundResults: [], session } }, lineup)
  if (!attempt) throw new Error('Missing fixture attempt.')
  expect(await officialRoundTicket(attempt, lineup, track, version)).toEqual(session)
  for (const change of [{ lighting: 'day' }, { weather: 'clear' }]) {
    await expect(officialRoundTicket({ ...attempt, session: { ...session, setup: { ...session.setup, cup: { ...cup, ...change } } } },
      lineup, track, version)).rejects.toThrow('frozen course')
  }
})

it('requires the scoring revision and each verified result to match the frozen lineup', () => {
  const lineup: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot, scoring: LINEUP_CUP_SCORING,
    calibration: { rounds: [{ kind: 'drift', driftPoints: 500, driftSeconds: 35 }] } } }
  const attempt = { ...row, scoring: LINEUP_CUP_SCORING, status: 'complete', roundTimesMs: [1200],
    mixedRoundResults: [{ kind: 'drift', score: 0 }] }
  const read = (changes: object) => decodeOfficialAttempt({ protocol: 1, attempt: { ...attempt, ...changes } }, lineup)
  expect(read({})?.mixedRoundResults).toEqual(attempt.mixedRoundResults)
  expect(() => read({ scoring: MIXED_CUP_SCORING })).toThrow('progress')
  expect(() => read({ mixedRoundResults: [{ kind: 'race', timeMicros: 1_200_000 }] })).toThrow('round result')
})
