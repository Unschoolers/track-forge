import { expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { OfficialCupFlow } from '@/application/race/officialCupFlow'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import type { ProofCaptureResult } from '@/application/race/proofCapture'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { asTrackId, type Track } from '@/domain/model'
import type { ReplaySetup } from '@/domain/race/replayContract'
import { personalHash } from '@/application/progression/cloudProgressWire'

async function fixture(count = 1, rehearsal = false) {
  const week = WEEKLY_CUP_START + 14
  const original = createStarterTrack(asTrackId('local'), 1)
  const ids = Array.from({ length: count }, (_, index) => `official-event-${String(index + 1).repeat(64)}`)
  const tracks = ids.map(id => freezeCupCourse(original, id))
  const courses = await Promise.all(tracks.map(async track => {
    const content = JSON.stringify(track)
    return { trackId: track.id, content, contentDigest: await personalHash(content) }
  }))
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64),
    snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: ids } }
  const attemptId = '11111111-1111-4111-8111-111111111111'
  const physicsVersion = 'c'.repeat(64)
  const sessions = await Promise.all(tracks.map(async (track, index) => {
    const course = courses[index]
    if (!course) throw new Error('Missing fixture course.')
    return { sessionId: `11111111-1111-4111-8111-11111111111${index + 1}`,
      trackId: await personalHash(JSON.stringify(['weekly-cup-course', track.id])),
      revision: course.contentDigest, physicsVersion, issuedAt: 1, expiresAt: 900001,
      setup: { car: configuration.snapshot.car, laps: 1, seed: 1,
        cup: { attemptId, revision: configuration.revision, roundIndex: index, lighting: track.lighting, weather: 'clear' } } }
  }))
  const base = { week, revision: configuration.revision, attemptId, roundCount: count, physicsVersion,
    remainingSessions: 47, remainingStarts: 6, remainingRestarts: 3, roundRestartRequired: false }
  const roundTimesMs: number[] = []
  let submissions = 0
  let owner = '111'
  const request = vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
    const session = sessions[roundTimesMs.length]
    switch (body.action) {
      case 'read': return { protocol: 1, attempt: null }
      case 'issue': return { protocol: 1, attempt: { ...base, roundTimesMs: [...roundTimesMs], status: 'issued', session } }
      case 'submit': {
        if (!session || body.sessionId !== session.sessionId) throw new Error('Unexpected session.')
        if (++submissions % 2 === 1) return { protocol: 1, attempt: { ...base, roundTimesMs: [...roundTimesMs], status: 'pending' },
          submission: { sessionId: session.sessionId, status: 'pending' } }
        const timeMs = 1234 + roundTimesMs.length
        roundTimesMs.push(timeMs)
        return { protocol: 1, attempt: { ...base, roundTimesMs: [...roundTimesMs],
          status: roundTimesMs.length === count ? 'complete' : 'ready' },
          submission: { sessionId: session.sessionId, status: 'verified', timeMs } }
      }
      default: throw new Error('Unexpected attempt request.')
    }
  })
  const rivalRound = vi.fn<NonNullable<CloudProgressPort['verifiedCupLeaderRound']>>()
  const cloud = { verifiedCupLeaderRound: rivalRound, rehearsalKey: () => rehearsal ? 'run-a' : undefined,
    snapshot: () => ({ userId: owner }), officialCupAttempt: request,
    weeklyCupCourse: async (_week: number, _revision: string, id: string) => courses.find(course => course.trackId === id) } as unknown as CloudProgressPort
  let captured: RaceSessionSnapshot
  let capture: ProofCaptureResult | null = null
  let runId = 0
  const startProofCapture = vi.fn((course: Track, setup: ReplaySetup) => {
    capture = { status: 'recording' }
    captured = { track: course, runId: ++runId, setup: { ...setup, cupPractice: true } } as unknown as RaceSessionSnapshot
  })
  const race = { startProofCapture, stop: vi.fn(), snapshot: () => captured, proofCaptureResult: () => capture } as unknown as RaceSessionPort
  let state = { mode: 'home', overlay: { type: 'cup' }, currentTrack: original, cup: null,
    weeklyCupMenu: { week, status: 'ready', configuration, courses: tracks }, preferences: {}, notice: null } as unknown as AppSnapshot
  const flow = new OfficialCupFlow({ cloud, race, snapshot: () => state, update: next => { state = next } })
  async function start(rival?: Extract<AppCommand, { type: 'prepare-weekly-cup' }>['rival']) {
    expect(flow.dispatch({ type: 'prepare-weekly-cup', week, ...(rival ? { rival } : {}) })).toBe(true)
    await vi.waitFor(() => expect(state.cupPractice?.status).toBe('racing'))
  }
  function finish() {
    capture = { status: 'complete', controls: [[1, 0, 1, 0, 0]] }
    flow.observe({ ...race.snapshot(), result: { outcome: 'finished', playerTime: 99 } } as unknown as RaceSessionSnapshot)
    expect(state.cupPractice?.status).toBe('ready')
  }
  return { flow, week, original, base, rivalRound, ids, sessions, request, startProofCapture, start, finish, state: () => state, pause: () => { state = { ...state, paused: true, overlay: { type: 'pause' } } },
    switchAccount: () => { owner = '222' } }
}

it.each([1, 2])('captures and retries the same tape for each of %s ordered rounds and displays only verified times', async count => {
  const f = await fixture(count)
  await f.start()
  for (let index = 0; index < count; index++) {
    expect(f.state().cupPractice?.round).toBe(index + 1)
    f.finish()
    f.flow.dispatch({ type: 'next-cup-practice' })
    await vi.waitFor(() => expect(f.state().notice).toContain('pending'))
    f.flow.dispatch({ type: 'next-cup-practice' })
    await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('complete'))
    expect(f.state().cupPractice?.verifiedTimeMicros).toBe((1234 + index) * 1000)
    const tapes = f.request.mock.calls.filter(([body]) => body.action === 'submit').map(([body]) => body)
    expect(tapes).toHaveLength((index + 1) * 2)
    expect(tapes[index * 2]).toEqual(tapes[index * 2 + 1])
    expect(tapes[index * 2]).not.toHaveProperty('timeMs')
    f.flow.dispatch({ type: 'next-cup-practice' })
    if (index + 1 < count) await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  }
  await vi.waitFor(() => expect(f.state().mode).toBe('home'))
  expect(f.state().currentTrack).toBe(f.original)
  expect(f.state().cup).toBeNull()
  expect(f.startProofCapture).toHaveBeenCalledTimes(count)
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
    remainingRestarts: 2, roundRestartRequired: true, session } })
  f.flow.dispatch({ type: 'restart-race' })
  await vi.waitFor(() => expect(f.state().cupPractice?.remainingRestarts).toBe(2))
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'restart-round', sessionId: f.sessions[0]?.sessionId }), expect.anything())
  expect(f.startProofCapture).toHaveBeenCalledTimes(2)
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
