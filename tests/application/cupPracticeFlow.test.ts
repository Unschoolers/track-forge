import { raceTuning } from '../fixtures/garageTuningContract'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint } from '@/domain/race/playerStatAllocation'
import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { CupPracticeFlow } from '@/application/race/cupPracticeFlow'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import type { ProofCaptureResult } from '@/application/race/proofCapture'
import type { ReplaySetup } from '@/domain/race/replayContract'
import { personalHash } from '@/application/progression/cloudProgressWire'

const draftId = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const original = createStarterTrack(asTrackId('local-track'), 1)
const ids = ['1', '2', '3'].map(value => `official-event-${value.repeat(64)}`)
const tracks = ids.map(id => freezeCupCourse(original, id))
const snapshot = { ...weeklyCup(WEEKLY_CUP_START), trackIds: ids }

const practiceBuild = transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS[snapshot.car], 'braking', 'speed')

async function fixture(owner = true) {
  const courses = await Promise.all(tracks.map(async track => {
    const content = JSON.stringify(track)
    return { trackId: track.id, content, contentDigest: await personalHash(content) }
  }))
  const receipt = { draftId, revision, courseDigests: courses.map(course => course.contentDigest),
    roundTimesMs: [12000, 12000, 12000], replayDigest: 'c'.repeat(64) }
  const sessionId = '11111111-1111-4111-8111-111111111111'
  const tickets = await Promise.all(ids.map(async (id, index) => ({
    sessionId, trackId: await personalHash(JSON.stringify(['cup-private-practice', draftId, id])),
    revision: courses[index]?.contentDigest, physicsVersion: 'd'.repeat(64), issuedAt: 1, expiresAt: 900001,
    setup: { car: snapshot.car, laps: 1, seed: 1, cup: { attemptId: sessionId, revision, roundIndex: index,
      lighting: original.lighting, weather: 'clear' } },
  })))
  const verified = { status: 'verified', timeMicros: 12345000, proofHash: 'c'.repeat(64), physicsVersion: 'd'.repeat(64) }
  const certified = new Set<number>()
  let activeRound = 0
  let resumed: unknown = null
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'certification-resume') return resumed
    if (body.action === 'certification-start') {
      activeRound = Number(body.round)
      return certified.has(activeRound) ? verified : { status: 'issued', session: tickets[activeRound] }
    }
    if (body.action === 'certification-submit') { certified.add(activeRound); return verified }
    if (body.action === 'prepare') return { draftId, configuration: { schemaVersion: 1, source: 'published', revision, snapshot }, rounds: courses }
    if (body.action === 'course') return courses[Number(body.round)]
    if (body.action === 'complete') return receipt
    throw new Error('Unexpected practice request.')
  })
  const account = { userId: '111', cupPracticeAllowed: owner }
  const cloud = { snapshot: () => account, cupPractice: request } as unknown as CloudProgressPort
  const start = vi.fn()
  let capture: ProofCaptureResult | null = null
  let capturedRace: RaceSessionSnapshot
  const startProofCapture = vi.fn((track: Track, setup: ReplaySetup) => {
    capture = { status: 'recording' }
    capturedRace = { track, runId: 1, setup: { ...setup, difficulty: 'normal', mode: 'time-trial', cupPractice: true } } as unknown as RaceSessionSnapshot
  })
  const race = { start, startProofCapture, snapshot: () => capturedRace, proofCaptureResult: () => capture, creatorGhostChallenge: () => ({ car: snapshot.car, laps: 1, time: 12, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 12, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] }) } as unknown as RaceSessionPort
  let state = { mode: 'home', overlay: { type: 'cup' }, currentTrack: original, cup: null,
    preferences: { playerBuilds: { ...DEFAULT_PLAYER_BUILDS, [snapshot.car]: practiceBuild } }, notice: null } as unknown as AppSnapshot
  const flow = new CupPracticeFlow({ cloud, race, snapshot: () => state, update: next => { state = next } })
  function finish(track: Track) {
    const setup = { car: snapshot.car, difficulty: 'normal', laps: 1, mode: 'time-trial', cupPractice: true }
    expect(flow.observe({ track, setup, result: { outcome: 'finished', playerTime: 12 } } as unknown as RaceSessionSnapshot)).toBe(true)
  }
  function finishCertified() {
    capture = { status: 'complete', controls: [[1, 0, 1, 0, 0]] }
    expect(flow.observe({ ...capturedRace, result: { outcome: 'finished', playerTime: 12 } } as unknown as RaceSessionSnapshot)).toBe(true)
  }
  return { flow, request, start, startProofCapture, finish, finishCertified, state: () => state, account,
    certified, verified, setResumed: (value: unknown) => { resumed = value } }
}

it('runs all three ordered private rounds and saves only the practice receipt', async () => {
  const f = await fixture()
  f.flow.dispatch({ type: 'start-cup-practice', draftId })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  for (const [index, track] of tracks.entries()) {
    expect(f.start).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({ id: track.id }), expect.objectContaining({
      cupPractice: true, car: snapshot.car, laps: 1, playerTuning: raceTuning(practiceBuild),
    }))
    f.finish(track)
    expect(f.state().cupPractice?.status).toBe('ready')
    f.flow.dispatch({ type: 'next-cup-practice' })
  }
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('complete'))
  expect(f.request.mock.calls.filter(([body]) => body.action === 'complete')).toHaveLength(1)
  expect(f.state().cup).toBeNull()
  f.flow.dispatch({ type: 'go-home' })
  expect(f.state().currentTrack).toBe(original)
  expect(f.state().cupPractice).toBeUndefined()
})

it('never accesses private drafts for non-owners and blocks stale account completion', async () => {
  const nonOwner = await fixture(false)
  nonOwner.flow.dispatch({ type: 'start-cup-practice', draftId })
  expect(nonOwner.request).not.toHaveBeenCalled()
  const f = await fixture()
  f.flow.dispatch({ type: 'start-cup-practice', draftId })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  f.account.cupPracticeAllowed = false
  f.finish(tracks[0] as Track)
  expect(f.state().cupPractice).toBeUndefined()
  expect(f.request.mock.calls.filter(([body]) => body.action === 'complete')).toHaveLength(0)
})

it('certifies every private round using server seed and stock capture, never legacy publication', async () => {
  const f = await fixture()
  f.flow.dispatch({ type: 'start-cup-practice', draftId, certify: true })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  expect(f.start).not.toHaveBeenCalled()
  for (let index = 0; index < tracks.length; index++) {
    await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ round: index + 1, status: 'racing' }))
    f.finishCertified()
    expect(f.state().cupPractice?.status).toBe('ready')
    f.flow.dispatch({ type: 'next-cup-practice' })
    await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ status: 'complete', verifiedTimeMicros: 12345000 }))
    if (index < tracks.length - 1) f.flow.dispatch({ type: 'next-cup-practice' })
  }
  expect(f.startProofCapture).toHaveBeenCalledTimes(tracks.length)
  for (const [, setup] of f.startProofCapture.mock.calls) expect(setup.playerTuning).toBeUndefined()
  expect(f.startProofCapture).toHaveBeenCalledWith(expect.anything(), expect.anything(), undefined, 'private')
  expect(f.request.mock.calls.filter(([body]) => body.action === 'complete')).toHaveLength(0)
  expect(f.state().notice).toContain('All Cup rounds server-certified')
  f.flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(f.state().cupPractice).toBeUndefined())
  expect(f.state().currentTrack).toBe(original)
  expect(f.state().overlay).toEqual({ type: 'cup' })
  expect(f.state().notice).toContain('All Cup rounds server-certified')
})

it('recovers a durable certification before fetching or starting the original draft', async () => {
  const f = await fixture()
  f.setResumed({ status: 'pending' })
  f.flow.dispatch({ type: 'start-cup-practice', draftId, certify: true })
  await vi.waitFor(() => expect(f.state().notice).toContain('Proof accepted'))
  expect(f.request).toHaveBeenCalledTimes(1)
  expect(f.startProofCapture).not.toHaveBeenCalled()
})

it('skips certified rounds after reopening the same draft', async () => {
  const f = await fixture()
  f.certified.add(0)
  f.setResumed(f.verified)
  f.flow.dispatch({ type: 'start-cup-practice', draftId, certify: true })
  await vi.waitFor(() => expect(f.state().cupPractice).toMatchObject({ round: 2, status: 'racing' }))
  expect(f.startProofCapture).toHaveBeenCalledOnce()
})
