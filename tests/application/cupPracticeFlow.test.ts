import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { CupPracticeFlow } from '@/application/race/cupPracticeFlow'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { personalHash } from '@/application/progression/cloudProgressWire'

const draftId = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const original = createStarterTrack(asTrackId('local-track'), 1)
const ids = ['1', '2', '3'].map(value => 'official-event-' + value.repeat(64))
const tracks = ids.map(id => freezeCupCourse(original, id))
const snapshot = { ...weeklyCup(WEEKLY_CUP_START), trackIds: ids }

async function fixture(owner = true) {
  const courses = await Promise.all(tracks.map(async track => {
    const content = JSON.stringify(track)
    return { trackId: track.id, content, contentDigest: await personalHash(content) }
  }))
  const receipt = { draftId, revision, courseDigests: courses.map(course => course.contentDigest),
    roundTimesMs: [12000, 12000, 12000], replayDigest: 'c'.repeat(64) }
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'prepare') return { draftId, configuration: { schemaVersion: 1, source: 'published', revision, snapshot }, rounds: courses }
    if (body.action === 'course') return courses[Number(body.round)]
    if (body.action === 'complete') return receipt
    throw new Error('Unexpected practice request.')
  })
  const account = { userId: '111', featureLab: owner }
  const cloud = { snapshot: () => account, cupPractice: request } as unknown as CloudProgressPort
  const start = vi.fn()
  const race = { start, creatorGhostChallenge: () => ({ car: snapshot.car, laps: 1, time: 12, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 12, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] }) } as unknown as RaceSessionPort
  let state = { mode: 'home', overlay: { type: 'cup' }, currentTrack: original, cup: null, preferences: {}, notice: null } as unknown as AppSnapshot
  const flow = new CupPracticeFlow({ cloud, race, snapshot: () => state, update: next => { state = next } })
  function finish(track: Track) {
    const setup = { car: snapshot.car, difficulty: 'normal', laps: 1, mode: 'time-trial', cupPractice: true }
    expect(flow.observe({ track, setup, result: { outcome: 'finished', playerTime: 12 } } as unknown as RaceSessionSnapshot)).toBe(true)
  }
  return { flow, request, start, finish, state: () => state, account }
}

it('runs all three ordered private rounds and saves only the practice receipt', async () => {
  const f = await fixture()
  f.flow.dispatch({ type: 'start-cup-practice', draftId })
  await vi.waitFor(() => expect(f.state().cupPractice?.status).toBe('racing'))
  for (const [index, track] of tracks.entries()) {
    expect(f.start).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({ id: track.id }), expect.objectContaining({ cupPractice: true, car: snapshot.car, laps: 1 }))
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
  f.account.featureLab = false
  f.finish(tracks[0] as Track)
  expect(f.state().cupPractice).toBeUndefined()
  expect(f.request.mock.calls.filter(([body]) => body.action === 'complete')).toHaveLength(0)
})
