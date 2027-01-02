import { expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { OfficialCupFlow } from '@/application/race/officialCupFlow'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import type { ProofCaptureResult } from '@/application/race/proofCapture'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { driftTrack, sprint } from '@/domain/race/driftLayouts'
import { LINEUP_CUP_SCORING, type CupRoundTarget, MIXED_CUP_SCORING, mixedCupBreakdown, type MixedCupRoundResult } from '@/domain/race/mixedCup'
import { TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { asTrackId, type Track } from '@/domain/model'
import type { ReplaySetup } from '@/domain/race/replayContract'
import { personalHash } from '@/application/progression/cloudProgressWire'

const calibration = { raceMicros: 2_000_000, driftPoints: 500, driftSeconds: 35 }

function fixtureScoring(mixed: boolean | readonly CupRoundTarget[], tuned: boolean): Pick<WeeklyCupConfiguration['snapshot'], 'scoring' | 'calibration'> {
  if (typeof mixed !== 'boolean') return { scoring: LINEUP_CUP_SCORING, calibration: { rounds: mixed } }
  return mixed ? { scoring: MIXED_CUP_SCORING, calibration } : { scoring: tuned ? TUNED_CUP_SCORING : VERIFIED_CUP_SCORING }
}

async function fixture(count = 1, rehearsal = false, tuned = false, mixed: boolean | readonly CupRoundTarget[] = false) {
  function clock(index: number) {
    if (typeof mixed === 'boolean') return mixed && index === 1 ? calibration.driftSeconds : undefined
    const target = mixed[index]
    return target?.kind === 'drift' ? target.driftSeconds : undefined
  }
  const week = WEEKLY_CUP_START + 14
  const original = createStarterTrack(asTrackId('local'), 1)
  const ids = Array.from({ length: count }, (_, index) => `official-event-${String(index + 1).repeat(64)}`)
  const tracks = ids.map((id, index) => freezeCupCourse(clock(index) ? driftTrack(sprint) : original, id))
  const courses = await Promise.all(tracks.map(async track => {
    const content = JSON.stringify(track)
    return { trackId: track.id, content, contentDigest: await personalHash(content) }
  }))
  const format = fixtureScoring(mixed, tuned)
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64),
    snapshot: { ...weeklyCup(week), ...format, trackIds: ids } }
  const attemptId = '11111111-1111-4111-8111-111111111111'
  const physicsVersion = 'c'.repeat(64)
  const car = configuration.snapshot.car
  const allocation = { ...DEFAULT_PLAYER_BUILDS[car], speed: 7, acceleration: 3 }
  const playerTuning = { revision: TUNED_CUP_TUNING_REVISION, allocation }
  const build = tuned ? { playerTuning } : {}
  const sessions = await Promise.all(tracks.map(async (track, index) => {
    const course = courses[index]
    if (!course) throw new Error('Missing fixture course.')
    return { sessionId: `11111111-1111-4111-8111-11111111111${index + 1}`,
      trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
      revision: course.contentDigest, physicsVersion, issuedAt: 1, expiresAt: 900001,
      setup: { car: configuration.snapshot.car, laps: 1, seed: 1, ...build,
        cup: { attemptId, revision: configuration.revision, roundIndex: index, lighting: track.lighting, weather: 'clear',
          ...(clock(index) ? { driftSeconds: clock(index) } : {}) } } }
  }))
  const base = { week, revision: configuration.revision, attemptId, roundCount: count, physicsVersion, ...build,
    ...(mixed ? { scoring: format.scoring } : {}),
    remainingSessions: 47, remainingStarts: 9, remainingRestarts: 5, roundRestartRequired: false }
  const roundTimesMs: number[] = []
  const mixedRoundResults: MixedCupRoundResult[] = []
  const progress = () => ({ roundTimesMs: [...roundTimesMs], ...(mixed ? { mixedRoundResults: [...mixedRoundResults] } : {}) })
  let submissions = 0
  let owner = '111'
  const request = vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
    const session = sessions[roundTimesMs.length]
    switch (body.action) {
      case 'read': return { protocol: 1, attempt: null }
      case 'issue': return { protocol: 1, attempt: { ...base, ...progress(), status: 'issued', session } }
      case 'submit': {
        if (!session || body.sessionId !== session.sessionId) throw new Error('Unexpected session.')
        if (++submissions % 2 === 1) return { protocol: 1, attempt: { ...base, ...progress(), status: 'pending' },
          submission: { sessionId: session.sessionId, status: 'pending' } }
        const timeMs = 1234 + roundTimesMs.length
        roundTimesMs.push(timeMs)
        const result = mixed ? addMixedRound(mixedRoundResults, timeMs, clock(mixedRoundResults.length)) : {}
        return { protocol: 1, attempt: { ...base, ...progress(),
          status: roundTimesMs.length === count ? 'complete' : 'ready' },
          submission: { sessionId: session.sessionId, status: 'verified', timeMs, ...result } }
      }
      default: throw new Error('Unexpected attempt request.')
    }
  })
  const rivalRound = vi.fn<NonNullable<CloudProgressPort['verifiedCupLeaderRound']>>()
  const downloadCourse = vi.fn(async (_week: number, _revision: string, id: string, _signal?: AbortSignal) => {
    const course = courses.find(item => item.trackId === id)
    if (!course) throw new Error('Missing fixture course.')
    return course
  })
  const cloud = { verifiedCupLeaderRound: rivalRound, rehearsalKey: () => rehearsal ? 'run-a' : undefined,
    snapshot: () => ({ userId: owner }), officialCupAttempt: request, weeklyCupCourse: downloadCourse } as unknown as CloudProgressPort
  let captured: RaceSessionSnapshot
  let capture: ProofCaptureResult | null = null
  let runId = 0
  const startProofCapture = vi.fn((course: Track, setup: ReplaySetup) => {
    capture = { status: 'recording' }
    captured = { track: course, runId: ++runId, setup: { ...setup, cupPractice: true } } as unknown as RaceSessionSnapshot
  })
  const race = { startProofCapture, stop: vi.fn(), snapshot: () => captured, proofCaptureResult: () => capture } as unknown as RaceSessionPort
  let state = { mode: 'home', overlay: { type: 'cup', view: 'weekly' }, currentTrack: original, cup: null,
    weeklyCupMenu: { week, status: 'ready', configuration, courses: tracks }, preferences: { playerBuilds: { ...DEFAULT_PLAYER_BUILDS, [car]: allocation } }, notice: null } as unknown as AppSnapshot
  const updates: AppSnapshot[] = []
  const flow = new OfficialCupFlow({ cloud, race, snapshot: () => state, update: next => { state = next; updates.push(next) } })
  function review(attemptId: string | null = null, rival: Extract<AppCommand, { type: 'review-verified-cup' }>['rival'] = { kind: 'leader' }) {
    expect(flow.dispatch({ type: 'review-verified-cup', week, revision: configuration.revision,
      attemptId, rival, rivalName: rival.kind === 'leader' ? 'World leader' : 'Selected rival' })).toBe(true)
  }
  async function start(rival?: Extract<AppCommand, { type: 'prepare-weekly-cup' }>['rival']) {
    review(null, rival ?? { kind: 'leader' })
    expect(flow.dispatch({ type: 'prepare-weekly-cup', week, ...(rival ? { rival } : {}) })).toBe(true)
    await vi.waitFor(() => expect(state.cupPractice?.status).toBe('racing'))
  }
  function finish() {
    capture = { status: 'complete', controls: [[1, 0, 1, 0, 0]] }
    flow.observe({ ...race.snapshot(), result: { outcome: 'finished', playerTime: 99 } } as unknown as RaceSessionSnapshot)
    expect(state.cupPractice?.status).toBe('ready')
  }
  return { flow, week, configuration, original, base, rivalRound, ids, sessions, courses, downloadCourse, request, startProofCapture, start, review, finish, updates, state: () => state, pause: () => { state = { ...state, paused: true, overlay: { type: 'pause' } } },
    switchAccount: () => { owner = '222' }, playerTuning, changeSavedBuild: () => {
      state = { ...state, preferences: { ...state.preferences, playerBuilds: DEFAULT_PLAYER_BUILDS } }
    } }
}

function addMixedRound(rounds: MixedCupRoundResult[], timeMs: number, driftSeconds?: number): { result: MixedCupRoundResult } {
  const result: MixedCupRoundResult = driftSeconds === undefined ? { kind: 'race', timeMicros: timeMs * 1000 } : { kind: 'drift', score: 420 }
  rounds.push(result)
  return { result }
}

it('advances Race into stock Drift and shows the calibrated Cup score only after verification', async () => {
  const f = await fixture(2, false, false, true)
  await f.start()
  expect(f.state().cupPractice).toMatchObject({ roundKind: 'race', status: 'racing' })
  f.finish()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ roundKind: 'drift', status: 'racing' }))
  expect(f.startProofCapture).toHaveBeenLastCalledWith(expect.objectContaining({ id: f.ids[1] }),
    expect.objectContaining({ cup: expect.objectContaining({ driftSeconds: calibration.driftSeconds }) }), undefined, { driftAutoAccelerate: true })
  f.finish()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  expect(f.state().cupPractice?.mixedScore).toBeUndefined()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ roundKind: 'drift', status: 'complete', driftPoints: 420,
    mixedScore: { ...mixedCupBreakdown(calibration, 1_234_000, 420), raceMicros: 1_234_000 } }))
  expect(f.state().cupPractice?.verifiedTimeMicros).toBeUndefined()
  expect(f.rivalRound).not.toHaveBeenCalled()
})

it('verifies consecutive Drifts with different clocks and includes both scores when Race finishes last', async () => {
  const targets = [
    { kind: 'drift', driftPoints: 420, driftSeconds: 21 },
    { kind: 'drift', driftPoints: 840, driftSeconds: 45 },
    { kind: 'race', raceMicros: 1_236_000 },
  ] as const
  const f = await fixture(targets.length, false, false, targets)
  await f.start()
  for (const [index, target] of targets.entries()) {
    await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ round: index + 1, roundKind: target.kind, status: 'racing' }))
    const ticket = f.startProofCapture.mock.calls[index]?.[1]
    expect(ticket?.cup?.driftSeconds).toBe(target.kind === 'drift' ? target.driftSeconds : undefined)
    f.finish()
    f.flow.dispatch({ type: 'next-cup-practice' })
    await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
    expect(f.state().cupPractice?.lineupScore).toBeUndefined()
    f.flow.dispatch({ type: 'next-cup-practice' })
  }
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({
    status: 'complete', verifiedTimeMicros: 1_236_000,
    lineupScore: { points: 1_333_333, rounds: [
      { kind: 'drift', points: 500_000 }, { kind: 'drift', points: 333_333 }, { kind: 'race', points: 500_000 },
    ] },
  }))
  expect(f.state().cupPractice?.driftPoints).toBeUndefined()
  expect(f.rivalRound).not.toHaveBeenCalled()
})

it.each([1, 2])('captures and retries the same tape for each of %s ordered rounds and displays only verified times', async count => {
  const f = await fixture(count)
  await f.start()
  for (let index = 0; index < count; index++) {
    expect(f.state().cupPractice?.round).toBe(index + 1)
    f.finish()
    f.flow.dispatch({ type: 'next-cup-practice' })
    await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
    f.flow.dispatch({ type: 'next-cup-practice' })
    if (index + 1 < count) {
      await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ status: 'racing', round: index + 2, remainingRestarts: 5 }))
    } else {
      await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('complete'))
    }
    expect(f.updates.map(update => update.cupPractice)).toContainEqual(expect.objectContaining({
      status: 'complete', round: index + 1, verifiedTimeMicros: (1234 + index) * 1000,
    }))
    const tapes = f.request.mock.calls.filter(([body]) => body.action === 'submit').map(([body]) => body)
    expect(tapes).toHaveLength((index + 1) * 2)
    expect(tapes[index * 2]).toEqual(tapes[index * 2 + 1])
    expect(tapes[index * 2]).not.toHaveProperty('timeMs')
  }
  const verified = f.state()
  const commands = f.request.mock.calls.length
  f.flow.dispatch({ type: 'restart-race' })
  expect(f.state()).toBe(verified)
  expect(f.request).toHaveBeenCalledTimes(commands)
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().mode).toBe('home'))
  expect(f.state().currentTrack).toBe(f.original)
  expect(f.state().cup).toBeNull()
  expect(f.startProofCapture).toHaveBeenCalledTimes(count)
})

it('reviews the current Weekly Cup and rival without reading, issuing or starting a run', async () => {
  const f = await fixture()
  f.review(null, { kind: 'personal' })
  expect(f.state().overlay).toMatchObject({ type: 'cup', view: 'weekly', preparation: {
    week: f.week, revision: f.configuration.revision, attemptId: null,
    rival: { kind: 'personal' }, rivalName: 'Selected rival',
  } })
  expect(f.request).not.toHaveBeenCalled()
  expect(f.downloadCourse).not.toHaveBeenCalled()
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('refuses to retry another device’s active round when confirming a new start', async () => {
  const f = await fixture()
  f.review()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'ready', roundTimesMs: [], roundRestartRequired: true } })
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.state().notice).toContain('Cup attempt changed'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('does not issue a first run when Start is dispatched without Weekly Cup preparation', async () => {
  const f = await fixture()
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.state().notice).toContain('Prepare'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.downloadCourse).not.toHaveBeenCalled()
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('does not accept a late proof response after the signed-in account changes', async () => {
  const f = await fixture()
  await f.start()
  f.finish()
  let release: () => void = () => { throw new Error('Submission did not start.') }
  const wait = new Promise<void>(resolve => { release = resolve })
  f.request.mockImplementationOnce(async () => {
    await wait
    return { protocol: 1, attempt: { ...f.base, status: 'complete', roundTimesMs: [1234] },
      submission: { sessionId: f.sessions[0]?.sessionId, status: 'verified', timeMs: 1234 } }
  })
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('saving'))
  f.switchAccount()
  release()
  await vi.waitFor(() => expect(f.state().mode).toBe('home'))
  expect(f.state().notice).toContain('account changed')
  expect(f.state().cupPractice).toBeUndefined()
})

it('never applies an old pending tape response to a generation restarted on another device', async () => {
  const f = await fixture()
  await f.start()
  f.finish()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  f.request.mockResolvedValueOnce({ protocol: 1,
    attempt: { ...f.base, attemptId: '22222222-2222-4222-8222-222222222222', status: 'complete', roundTimesMs: [1234] },
    submission: { sessionId: f.sessions[0]?.sessionId, status: 'verified', timeMs: 1234 } })
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('attempt changed'))
  expect(f.state().cupPractice?.verifiedTimeMicros).toBeUndefined()
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})

it('restarts a paused round only with a new server ticket and updates remaining restarts', async () => {
  const f = await fixture()
  await f.start()
  f.pause()
  const session = { ...f.sessions[0], sessionId: '33333333-3333-4333-8333-333333333333' }
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
    remainingRestarts: 4, roundRestartRequired: true, session } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.state().cupPractice?.remainingRestarts).toBe(4))
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'restart-round', sessionId: f.sessions[0]?.sessionId }), expect.anything())
  expect(f.startProofCapture).toHaveBeenCalledTimes(2)
})

it('restarts only the provisional round and keeps the earlier verified Cup round', async () => {
  const f = await fixture(2)
  const original = f.sessions[1]
  if (!original) throw new Error('Missing fixture session.')
  const previousTimes = [1234]
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'ready', roundTimesMs: previousTimes } })
    .mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: previousTimes,
      roundRestartRequired: true, session: original } })
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  f.finish()
  const replacement = { ...original, sessionId: '33333333-3333-4333-8333-333333333333' }
  let resolveRestart: (response: unknown) => void = () => { throw new Error('Restart response was not attached.') }
  const response = new Promise<unknown>(resolve => { resolveRestart = resolve })
  f.request.mockReturnValueOnce(response)

  f.flow.dispatch({ type: 'restart-race' })
  try {
    await vi.waitFor(() => expect(f.request).toHaveBeenLastCalledWith({
      protocol: 1, action: 'restart-round', week: f.week, revision: f.base.revision, sessionId: original.sessionId,
    }, expect.anything()))
    f.flow.dispatch({ type: 'restart-race' })
  } finally {
    resolveRestart({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: previousTimes,
      remainingRestarts: 4, roundRestartRequired: true, session: replacement } })
  }
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ status: 'racing', round: 2, remainingRestarts: 4 }))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'issue', 'restart-round'])
  expect(f.startProofCapture).toHaveBeenCalledTimes(2)
  expect(f.startProofCapture).toHaveBeenLastCalledWith(expect.objectContaining({ id: f.ids[1] }),
    expect.objectContaining({ cup: expect.objectContaining({ attemptId: f.base.attemptId, roundIndex: 1 }) }), undefined)

  f.finish()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'complete', roundTimesMs: [...previousTimes, 1235],
    remainingRestarts: 4 }, submission: { sessionId: replacement.sessionId, status: 'verified', timeMs: 1235 } })
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ status: 'complete', round: 2, verifiedTimeMicros: 1_235_000 }))
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'submit', sessionId: replacement.sessionId }), expect.anything())
})

it('still submits the provisional finish when no round retries remain', async () => {
  const f = await fixture()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: null })
    .mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
      remainingRestarts: 0, roundRestartRequired: true, session: f.sessions[0] } })
  await f.start()
  f.finish()
  expect(f.state().cupPractice?.remainingRestarts).toBe(0)

  f.flow.dispatch({ type: 'restart-race' })
  expect(f.state().cupPractice?.status).toBe('ready')
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'issue'])

  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'issue', 'submit'])
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})

it.each(['pending', 'unconfirmed'] as const)('keeps the same proof when a submission is %s', async proof => {
  const f = await fixture()
  await f.start()
  f.finish()
  if (proof === 'unconfirmed') {
    f.request.mockRejectedValueOnce(new Error('Submission connection lost.'))
      .mockRejectedValueOnce(new Error('Attempt read unavailable.'))
  }
  f.flow.dispatch({ type: 'next-cup-practice' })
  const notice = proof === 'pending' ? 'pending' : 'Attempt read unavailable.'
  await vi.waitFor(() => expect(f.state().notice).toContain(notice))
  const proofState = proof === 'pending' ? 'accepted' : 'unconfirmed'
  const commands = f.request.mock.calls.length

  f.flow.dispatch({ type: 'restart-race' })
  expect(f.state().cupPractice).toMatchObject({ status: 'ready', proofState, remainingRestarts: 5 })
  expect(f.request).toHaveBeenCalledTimes(commands)

  f.flow.dispatch({ type: 'next-cup-practice' })
  const submissions = () => f.request.mock.calls.map(([body]) => body).filter(body => body.action === 'submit')
  await vi.waitFor(() => expect(submissions()).toHaveLength(2))
  expect(submissions()[1]).toEqual(submissions()[0])
  expect(f.request).toHaveBeenCalledTimes(commands + 1)
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})

it('does not resubmit a permanently expired tape after authoritative readback', async () => {
  const f = await fixture()
  await f.start()
  f.finish()
  f.request.mockRejectedValueOnce(new Error('Expired session'))
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'ready', roundTimesMs: [], roundRestartRequired: true } })
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('retry'))
  expect(f.state().notice).toContain('session ended')
  expect(f.request.mock.calls.filter(([body]) => body.action === 'submit')).toHaveLength(1)
})

it('pins the chosen rival and projection through a paused-round restart', async () => {
  const f = await fixture()
  const projection = 'a'.repeat(64)
  const content = JSON.stringify({ version: 1, leaderboardId: projection, car: f.sessions[0]?.setup.car,
    time: 2, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }] })
  f.rivalRound.mockResolvedValue({ rival: 'personal', leader: { projectionId: projection, roundIndex: 0, trackId: f.ids[0],
    revision: f.base.revision, name: 'Racer', content } })
  await f.start({ kind: 'personal' })
  f.pause()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
    session: { ...f.sessions[0], sessionId: '33333333-3333-4333-8333-333333333333' } } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.startProofCapture).toHaveBeenCalledTimes(2))
  expect(f.rivalRound).toHaveBeenNthCalledWith(1, f.week, 0, undefined, expect.anything(), { kind: 'personal' })
  expect(f.rivalRound).toHaveBeenNthCalledWith(2, f.week, 0, projection, expect.anything(), { kind: 'personal' })
})

it.each([{ rival: 'nearest', leader: null }, { leader: null }])('announces the solo fallback for an unavailable or legacy rival %j', async response => {
  const f = await fixture()
  f.rivalRound.mockResolvedValueOnce(response).mockResolvedValue({ rival: 'leader', leader: null })
  await f.start({ kind: 'nearest' })
  expect(f.rivalRound).toHaveBeenCalledWith(f.week, 0, undefined, expect.anything(), { kind: 'nearest' })
  expect(f.startProofCapture).toHaveBeenCalledWith(expect.anything(), expect.anything(), undefined)
  expect(f.state().notice).toContain('Racing solo')
})

it('keeps rehearsal Cup races away from the live rival board', async () => {
  const f = await fixture(1, true)
  await f.start()
  expect(f.rivalRound).not.toHaveBeenCalled()
  f.flow.destroy()
})

it('defaults to the world leader without requesting another rival', async () => {
  const f = await fixture()
  f.rivalRound.mockResolvedValue({ rival: 'leader', leader: null })
  await f.start()
  expect(f.rivalRound).toHaveBeenCalledExactlyOnceWith(f.week, 0, undefined, expect.anything(), { kind: 'leader' })
})

it('falls back to the world leader and pins that replay on restart', async () => {
  const f = await fixture()
  const projection = 'a'.repeat(64)
  const content = JSON.stringify({ version: 1, leaderboardId: projection, car: f.sessions[0]?.setup.car,
    time: 2, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }] })
  f.rivalRound.mockResolvedValueOnce({ rival: 'friend', leader: null })
    .mockResolvedValue({ rival: 'leader', leader: { projectionId: projection, roundIndex: 0, trackId: f.ids[0],
      revision: f.base.revision, name: 'Racer', content } })
  await f.start({ kind: 'friend', friendId: 'friend-id' })
  expect(f.rivalRound).toHaveBeenNthCalledWith(1, f.week, 0, undefined, expect.anything(), { kind: 'friend', friendId: 'friend-id' })
  expect(f.rivalRound).toHaveBeenNthCalledWith(2, f.week, 0, undefined, expect.anything(), { kind: 'leader' })
  expect(f.state().notice).toContain('Racing the world leader instead')
  expect(f.state().verifiedCupRival?.kind).toBe('leader')
  expect(f.startProofCapture).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ name: 'Racer' }))
  f.pause()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
    session: { ...f.sessions[0], sessionId: '33333333-3333-4333-8333-333333333333' } } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.startProofCapture).toHaveBeenCalledTimes(2))
  expect(f.rivalRound).toHaveBeenCalledTimes(3)
  expect(f.rivalRound).toHaveBeenNthCalledWith(3, f.week, 0, projection, expect.anything(), { kind: 'leader' })
})

it('does not switch a pinned rival when the replay becomes unavailable', async () => {
  const f = await fixture()
  const projection = 'a'.repeat(64)
  const content = JSON.stringify({ version: 1, leaderboardId: projection, car: f.sessions[0]?.setup.car,
    time: 2, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }] })
  f.rivalRound.mockResolvedValueOnce({ rival: 'personal', leader: { projectionId: projection, roundIndex: 0,
    trackId: f.ids[0], revision: f.base.revision, name: 'Racer', content } })
    .mockResolvedValueOnce({ rival: 'personal', leader: null })
  await f.start({ kind: 'personal' })
  f.pause()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
    session: { ...f.sessions[0], sessionId: '33333333-3333-4333-8333-333333333333' } } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.startProofCapture).toHaveBeenCalledTimes(2))
  expect(f.rivalRound).toHaveBeenCalledTimes(2)
  expect(f.state().notice).toContain('Racing solo')
})

it('reports a failed replay request and continues verified capture solo', async () => {
  const f = await fixture()
  f.rivalRound.mockRejectedValue(new Error('Network unavailable'))
  await f.start({ kind: 'personal' })
  expect(f.rivalRound).toHaveBeenCalledTimes(1)
  expect(f.state().notice).toContain('could not be loaded')
  expect(f.startProofCapture).toHaveBeenCalledWith(expect.anything(), expect.anything(), undefined)
  f.pause()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'issued', roundTimesMs: [],
    session: { ...f.sessions[0], sessionId: '33333333-3333-4333-8333-333333333333' } } })
  const projection = 'a'.repeat(64)
  const content = JSON.stringify({ version: 1, leaderboardId: projection, car: f.sessions[0]?.setup.car,
    time: 2, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }] })
  f.rivalRound.mockResolvedValue({ rival: 'personal', leader: { projectionId: projection, roundIndex: 0,
    trackId: f.ids[0], revision: f.base.revision, name: 'Racer', content } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.startProofCapture).toHaveBeenCalledTimes(2))
  expect(f.rivalRound).toHaveBeenNthCalledWith(2, f.week, 0, undefined, expect.anything(), { kind: 'personal' })
  expect(f.startProofCapture).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ name: 'Racer' }))
})

it('never spends an issue or restart when repeated course downloads fail', async () => {
  const f = await fixture()
  f.downloadCourse.mockRejectedValue(new Error('Course download failed.'))
  for (let index = 0; index < 4; index++) {
    f.review()
    expect(f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })).toBe(true)
    await vi.waitFor(() => expect(f.state().notice).toContain('Course download failed'))
  }
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'read', 'read', 'read'])
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('validates course integrity before issuing the first session', async () => {
  const f = await fixture()
  const course = f.courses[0]
  if (!course) throw new Error('Missing fixture course.')
  f.downloadCourse.mockResolvedValueOnce({ ...course, content: `${course.content} ` })
  f.review()
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.state().notice).toContain('integrity'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  await f.start()
  expect(f.downloadCourse).toHaveBeenCalledTimes(2)
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'read', 'issue'])
})

it('does not replace an issued session when its course fails to load', async () => {
  const f = await fixture()
  await f.start()
  f.pause()
  f.downloadCourse.mockRejectedValueOnce(new Error('Course download failed.'))
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.state().notice).toContain('Course download failed'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'issue'])
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})

it('loads the first course before restarting a Cup and reuses it for launch', async () => {
  const f = await fixture()
  const previous = { ...f.base, status: 'complete', roundTimesMs: [1234] }
  const nextId = '22222222-2222-4222-8222-222222222222'
  const session = f.sessions[0]
  if (!session) throw new Error('Missing fixture session.')
  const nextSession = { ...session, setup: { ...session.setup, cup: { ...session.setup.cup, attemptId: nextId } } }
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: previous })
    .mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, attemptId: nextId, status: 'ready', roundTimesMs: [] } })
    .mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, attemptId: nextId, status: 'issued', roundTimesMs: [], session: nextSession } })
  f.review(previous.attemptId, { kind: 'leader' })
  f.flow.dispatch({ type: 'restart-verified-cup', week: f.week, attemptId: f.base.attemptId })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  expect(f.downloadCourse).toHaveBeenCalledOnce()
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read', 'restart', 'issue'])
  const downloadOrder = f.downloadCourse.mock.invocationCallOrder[0]
  const restartOrder = f.request.mock.invocationCallOrder[1]
  expect(downloadOrder).toBeLessThan(restartOrder ?? 0)
})

it('does not restart a completed Cup when the first course is unavailable', async () => {
  const f = await fixture()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'complete', roundTimesMs: [1234] } })
  f.downloadCourse.mockRejectedValueOnce(new Error('Course download failed.'))
  f.review(f.base.attemptId)
  f.flow.dispatch({ type: 'restart-verified-cup', week: f.week, attemptId: f.base.attemptId })
  await vi.waitFor(() => expect(f.state().notice).toContain('Course download failed'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
})

it('blocks direct fresh replay without matching Weekly Cup review before spending a new run', async () => {
  const f = await fixture()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'complete', roundTimesMs: [1234] } })
  f.flow.dispatch({ type: 'restart-verified-cup', week: f.week, attemptId: f.base.attemptId })
  await vi.waitFor(() => expect(f.state().notice).toContain('Prepare'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.downloadCourse).not.toHaveBeenCalled()
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('requires a new review if the player changes before Start Cup', async () => {
  const f = await fixture()
  f.review()
  f.switchAccount()
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.state().notice).toContain('Prepare'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('refuses a fresh replay when the matching attempt is still active', async () => {
  const f = await fixture()
  f.review(f.base.attemptId)
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'ready', roundTimesMs: [] } })
  f.flow.dispatch({ type: 'restart-verified-cup', week: f.week, attemptId: f.base.attemptId })
  await vi.waitFor(() => expect(f.state().notice).toContain('still active'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('blocks a replay reviewed for a different attempt before spending a new run', async () => {
  const f = await fixture()
  f.request.mockResolvedValueOnce({ protocol: 1, attempt: { ...f.base, status: 'complete', roundTimesMs: [1234] } })
  f.review('22222222-2222-4222-8222-222222222222')
  f.flow.dispatch({ type: 'restart-verified-cup', week: f.week, attemptId: f.base.attemptId })
  await vi.waitFor(() => expect(f.state().notice).toContain('Prepare'))
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.downloadCourse).not.toHaveBeenCalled()
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('does not issue the next round until its course is ready', async () => {
  const f = await fixture(2)
  await f.start()
  f.finish()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  f.downloadCourse.mockRejectedValueOnce(new Error('Course download failed.'))
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('Course download failed'))
  expect(f.updates.map(update => update.cupPractice)).toContainEqual(expect.objectContaining({
    status: 'complete', round: 1, verifiedTimeMicros: 1_234_000,
  }))
  expect(f.request.mock.calls.filter(([body]) => body.action === 'issue')).toHaveLength(1)
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})

it.each(['account', 'cancel'] as const)('does not issue after a late course response following %s change', async change => {
  const f = await fixture()
  const course = f.courses[0]
  if (!course) throw new Error('Missing fixture course.')
  let release: () => void = () => { throw new Error('Course download did not start.') }
  const wait = new Promise<void>(resolve => { release = resolve })
  f.downloadCourse.mockImplementationOnce(async () => { await wait; return course })
  f.review()
  f.flow.dispatch({ type: 'prepare-weekly-cup', week: f.week })
  await vi.waitFor(() => expect(f.downloadCourse).toHaveBeenCalledOnce())
  if (change === 'account') f.switchAccount()
  else f.flow.dispatch({ type: 'go-home' })
  release()
  if (change === 'account') await vi.waitFor(() => expect(f.state().notice).toContain('account changed'))
  else expect(f.downloadCourse.mock.calls[0]?.[3]?.aborted).toBe(true)
  await Promise.resolve()
  expect(f.request.mock.calls.map(([body]) => body.action)).toEqual(['read'])
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('keeps a saved Garage build out of both the stock Cup ticket request and the captured run', async () => {
  const f = await fixture()
  await f.start()
  const issue = f.request.mock.calls.find(([body]) => body.action === 'issue')
  expect(issue?.[0]).toMatchObject({ action: 'issue' })
  expect(issue?.[0]).not.toHaveProperty('playerTuning')
  expect(f.startProofCapture).toHaveBeenCalledOnce()
  expect(f.startProofCapture.mock.calls[0]?.[1].playerTuning).toBeUndefined()
})

it('sends tuning only on the first issue, then freezes the accepted tuning across tracks despite preference edits', async () => {
  const f = await fixture(2, false, true)
  await f.start()
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'issue', playerTuning: f.playerTuning }), expect.anything())
  expect(f.startProofCapture).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ playerTuning: f.playerTuning }), undefined)
  f.changeSavedBuild()
  f.finish()
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice?.round).toBe(2))
  const issues = f.request.mock.calls.filter(([body]) => body.action === 'issue')
  expect(issues).toHaveLength(2)
  expect(issues[1]?.[0]).not.toHaveProperty('playerTuning')
  expect(f.startProofCapture).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ playerTuning: f.playerTuning }), undefined)
})
