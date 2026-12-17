import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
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

it('captures only controls, retries the identical pending tape and displays the verified time', async () => {
  const week = WEEKLY_CUP_START + 14
  const original = createStarterTrack(asTrackId('local'), 1)
  const id = `official-event-${'a'.repeat(64)}`
  const track = freezeCupCourse(original, id)
  const content = JSON.stringify(track)
  const contentDigest = await personalHash(content)
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64),
    snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [id] } }
  const attemptId = '11111111-1111-4111-8111-111111111111'
  const session = { sessionId: attemptId, trackId: await personalHash(JSON.stringify(['weekly-cup-course', id])),
    revision: contentDigest, physicsVersion: 'c'.repeat(64), issuedAt: 1, expiresAt: 900001,
    setup: { car: configuration.snapshot.car, laps: 1, seed: 1,
      cup: { attemptId, revision: configuration.revision, roundIndex: 0, lighting: track.lighting, weather: 'clear' } } }
  const base = { week, revision: configuration.revision, attemptId, roundCount: 1, physicsVersion: session.physicsVersion,
    remainingSessions: 47, roundTimesMs: [] }
  let submissions = 0
  const request = vi.fn(async (body: Record<string, unknown>) => {
    switch (body.action) {
      case 'read': return { protocol: 1, attempt: null }
      case 'issue': return { protocol: 1, attempt: { ...base, status: 'issued', session } }
      case 'submit': return ++submissions === 1 ?
        { protocol: 1, attempt: { ...base, status: 'pending' }, submission: { sessionId: session.sessionId, status: 'pending' } } :
        { protocol: 1, attempt: { ...base, status: 'complete', roundTimesMs: [1234] },
          submission: { sessionId: session.sessionId, status: 'verified', timeMs: 1234 } }
      default: throw new Error('Unexpected attempt request.')
    }
  })
  const cloud = { snapshot: () => ({ userId: '111' }), officialCupAttempt: request,
    weeklyCupCourse: async () => ({ trackId: id, content, contentDigest }) } as unknown as CloudProgressPort
  let captured: RaceSessionSnapshot
  let capture: ProofCaptureResult | null = null
  const startProofCapture = vi.fn((course: Track, setup: ReplaySetup) => {
    capture = { status: 'recording' }
    captured = { track: course, runId: 1, setup: { ...setup, cupPractice: true } } as unknown as RaceSessionSnapshot
  })
  const race = { startProofCapture, stop: vi.fn(), snapshot: () => captured, proofCaptureResult: () => capture } as unknown as RaceSessionPort
  let state = { mode: 'home', overlay: { type: 'cup' }, currentTrack: original, cup: null,
    weeklyCupMenu: { week, status: 'ready', configuration, courses: [track] }, preferences: {}, notice: null } as unknown as AppSnapshot
  const flow = new OfficialCupFlow({ cloud, race, snapshot: () => state, update: next => { state = next } })
  expect(flow.dispatch({ type: 'prepare-weekly-cup', week })).toBe(true)
  await vi.waitFor(() => expect(state.cupPractice?.status).toBe('racing'))
  expect(startProofCapture).toHaveBeenCalledOnce()
  capture = { status: 'complete', controls: [[1, 0, 1, 0, 0]] }
  flow.observe({ ...race.snapshot(), result: { outcome: 'finished', playerTime: 99 } } as unknown as RaceSessionSnapshot)
  expect(state.cupPractice?.status).toBe('ready')
  flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(state.notice).toContain('pending'))
  flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(state.cupPractice?.status).toBe('complete'))
  expect(state.cupPractice?.verifiedTimeMicros).toBe(1234000)
  const tapes = request.mock.calls.filter(([body]) => body.action === 'submit').map(([body]) => body)
  expect(tapes).toHaveLength(2)
  expect(tapes[0]).toEqual(tapes[1])
  expect(tapes[0]).not.toHaveProperty('timeMs')
  expect(state.cup).toBeNull()
  flow.dispatch({ type: 'next-cup-practice' })
  await vi.waitFor(() => expect(state.mode).toBe('home'))
  expect(state.currentTrack).toBe(original)
})
