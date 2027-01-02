import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { DriverRaceFlow } from '@/application/progression/driverRaceFlow'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { RaceSession } from '@/application/race/raceSession'
import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { newQuestLedger } from '@/domain/progression/quests'
import { validateTrack } from '../../apps/api/validation/track-validator'
import { courseIdentity } from '@/application/race/raceRecords'
import { emptyDriverProgress, finishDriverRace, issueDriverRace } from '../../apps/api/src/progression/driverProgress'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'

const track = OFFICIAL_CIRCUITS[0].track
const setup = { car: 'yellow', difficulty: 'normal', laps: 1, mode: 'normal' } as const
const input = { steering: 0, throttle: 1, braking: false }

async function fixture() {
  let progress = emptyDriverProgress()
  let respond!: (response: Response) => void
  let online = true
  let clock = 100_000
  let finishStatus = 200
  let loseFinishResponse = false
  const finish = vi.fn()
  const start = vi.fn()
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/driver-start')) {
      const body = JSON.parse(String(init?.body))
      start(body)
      return new Promise<Response>(resolve => { respond = resolve })
    }
    if (String(url).endsWith('/driver-finish')) {
      const body = JSON.parse(String(init?.body))
      finish(body)
      if (finishStatus !== 200) return new Response('', { status: finishStatus })
      progress = finishDriverRace(progress, body.raceId, body, clock)
      if (loseFinishResponse) { loseFinishResponse = false; return new Response('', { status: 503 }) }
      return Response.json(progress.receipts.at(-1))
    }
    if (String(url).includes('/driver-receipt?')) return new Response('', { status: 404 })
    return Response.json({ userId: '1001', progress: { ledger: newQuestLedger(500),
      ownedOutfits: [], legacyImported: true, revision: 1, driverProgress: { totalXp: progress.totalXp, mastery: progress.mastery } } })
  })
  const cloud = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'token', clearCredentialState: async () => undefined,
  }, transport)
  await cloud.signIn()
  const geometry = new TrackGeometryService()
  const data = new Map<string, string>()
  const storage = { get: (key: string) => data.get(key) ?? null,
    set: (key: string, value: string) => { data.set(key, value); return true },
    remove: (key: string) => { data.delete(key); return true } }
  const flow = new DriverRaceFlow(cloud, geometry, () => online, vi.fn(), storage)
  const session = new RaceSession({
    geometry, scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 },
  })
  session.setStartGate(id => flow.isStartPending(id))
  session.subscribe(snapshot => flow.observe(snapshot))
  function terminal(): RaceSessionSnapshot {
    const snapshot = session.snapshot()
    return { ...snapshot, result: { mode: 'normal', outcome: 'finished', trackId: track.id,
      trackName: track.name, playerPlace: 1, playerTime: 20, newRecord: true, highScores: [],
      standings: [{ id: 'rival', car: 'red', player: false, place: 2, finishTime: 25, lap: 1 }] } }
  }
  return { cloud, flow, session, finish, start, terminal,
    recreate: () => new DriverRaceFlow(cloud, geometry, () => online, vi.fn(), storage),
    finishStatus: (status: number) => { finishStatus = status },
    loseFinishResponse: () => { loseFinishResponse = true },
    allow: async () => {
      await vi.waitFor(() => expect(start).toHaveBeenCalled())
      const body = start.mock.calls.at(-1)?.[0]
      const validated = await validateTrack(body.content)
      if (!validated.valid) throw new Error(validated.reason)
      expect(validated.course).toBe(courseIdentity(track))
      progress = issueDriverRace(progress, { ...setup, personalGhost: false, masteryEligible: true,
        course: validated.course, minimumElapsedMs: Math.max(10_000, Math.floor(validated.length / 500 * 1000)) }, clock)
      respond(Response.json({ raceId: progress.active?.id }))
      clock += 25_000
    },
    reject: (status: number) => respond(new Response('', { status })),
    disconnect: () => { online = false },
    destroy: () => { flow.destroy(); session.destroy() },
  }
}

describe('Career race authorization', () => {
  it('sends the actual frozen race setup, not a saved Garage preference', async () => {
    const f = await fixture()
    const tuning = { revision: 'garage-v5', allocation: { speed: 9, acceleration: 4, handling: 4, braking: 4, offroad: 4 } } as const
    try {
      f.session.start(track, { ...setup, playerTuning: tuning })
      await f.allow()
      expect(f.start).toHaveBeenCalledWith(expect.objectContaining({ car: 'yellow', tuningUsed: tuning }))
    } finally { f.destroy() }
  })

  it('never authorizes a skin test drive or submits career facts for it', async () => {
    const f = await fixture()
    f.session.start(track, { ...setup, skinTrial: 'yellow:vintage' })
    f.flow.observe(f.terminal())
    expect(f.start).not.toHaveBeenCalled()
    expect(f.finish).not.toHaveBeenCalled()
    expect(f.flow.status()).toBeUndefined()
    f.destroy()
  })

  it('authorizes a large painted track with compact appearance and the same course identity', async () => {
    const f = await fixture()
    try {
      f.session.start({ ...track, sceneryZones: zoneLayer('forest'),
        cityscapeAppearance: { sceneryZones: zoneLayer('city-park') } }, setup)
      await f.allow()
      const request = requireFixture(f.start.mock.calls.at(-1)?.[0])
      expect(JSON.parse(request.content)).toMatchObject({
        track: { sceneryZones: { version: 1 }, cityscapeAppearance: { sceneryZones: { version: 1 } } },
      })
    } finally { f.destroy() }
  })

  it('holds the countdown until authorized and persists the winning XP through the server award policy', async () => {
    const f = await fixture()
    try {
      f.session.start(track, setup)
      const initial = f.session.snapshot().telemetry.countdown
      f.session.advance(30, input)
      expect(f.session.snapshot().telemetry).toMatchObject({ phase: 'countdown', countdown: initial, waitingForStart: true, elapsed: 0 })
      await f.allow()
      await vi.waitFor(() => expect(f.flow.isStartPending(requireFixture(f.session.snapshot().runId))).toBe(false))
      f.session.advance(1, input)
      expect(f.session.snapshot().telemetry.countdown).toBeLessThan(initial)
      expect(f.session.snapshot().telemetry.waitingForStart).toBe(false)
      f.flow.observe(f.terminal())
      await vi.waitFor(() => expect(f.cloud.snapshot()?.progress?.driverProgress?.totalXp).toBe(565))
      expect(f.flow.status()).toMatchObject({ kind: 'confirmed', receipt: { xp: 565, totalXp: 565, newStars: 2 } })
      expect(f.flow.diagnostics()?.recent).toMatchObject([{ status: 'confirmed', car: 'yellow', playerTime: 20,
        receipt: { xp: 565, newStars: 2, breakdown: { finish: 25, cleanFinish: 15, masteryStars: 500 },
          details: { course: courseIdentity(track), ghostMastery: 'not-ghost-race' } } }])
      f.flow.observe(f.terminal())
      expect(f.finish).toHaveBeenCalledTimes(1)
    } finally { f.destroy() }
  })

  it('preserves the original authorization failure and allows ordinary non-XP play', async () => {
    const f = await fixture()
    try {
      f.session.start(track, setup)
      await vi.waitFor(() => expect(f.start).toHaveBeenCalled())
      f.reject(503)
      await vi.waitFor(() => expect(f.flow.status()).toEqual({ kind: 'unavailable', message: 'Cloud request failed (HTTP 503).' }))
      f.session.advance(1, input)
      expect(f.session.snapshot().telemetry.waitingForStart).toBe(false)
      f.flow.observe(f.terminal())
      expect(f.flow.status()).toEqual({ kind: 'unavailable', message: 'Cloud request failed (HTTP 503).' })
      expect(f.finish).not.toHaveBeenCalled()
    } finally { f.destroy() }
  })

  it('recovers a finish blocked by an update after restart without replacing the ticket or double granting XP', async () => {
    const f = await fixture()
    let restored: DriverRaceFlow | undefined
    try {
      f.session.start(track, setup)
      await f.allow()
      await vi.waitFor(() => expect(f.flow.isStartPending(requireFixture(f.session.snapshot().runId))).toBe(false))
      f.finishStatus(426)
      f.flow.observe(f.terminal())
      await vi.waitFor(() => expect(f.finish).toHaveBeenCalledTimes(1))
      const original = f.finish.mock.calls[0]?.[0]
      await vi.waitFor(() => expect(f.flow.status()).toMatchObject({ kind: 'unavailable' }))
      f.flow.destroy()
      restored = f.recreate()
      restored.observe({ ...f.session.snapshot(), runId: 9876 })
      expect(f.start).toHaveBeenCalledTimes(1)
      expect(restored.status()).toMatchObject({ kind: 'unavailable' })
      await vi.waitFor(() => expect(f.finish).toHaveBeenCalledTimes(2))
      f.finishStatus(200)
      await vi.waitFor(() => {
        restored?.retryPending()
        expect(f.cloud.snapshot()?.progress?.driverProgress?.totalXp).toBe(565)
      })
      expect(f.finish.mock.calls.every(call => JSON.stringify(call[0]) === JSON.stringify(original))).toBe(true)
      expect(f.start).toHaveBeenCalledTimes(1)
    } finally { restored?.destroy(); f.destroy() }
  })

  it('retries an accepted finish whose response was lost without granting XP twice', async () => {
    const f = await fixture()
    try {
      f.session.start(track, setup)
      await f.allow()
      await vi.waitFor(() => expect(f.flow.isStartPending(requireFixture(f.session.snapshot().runId))).toBe(false))
      f.loseFinishResponse()
      f.flow.observe(f.terminal())
      await vi.waitFor(() => expect(f.flow.status()).toMatchObject({ kind: 'unavailable' }))
      await vi.waitFor(() => {
        f.flow.retryPending()
        expect(f.cloud.snapshot()?.progress?.driverProgress?.totalXp).toBe(565)
      })
      expect(f.finish).toHaveBeenCalledTimes(2)
      expect(f.finish.mock.calls[1]?.[0]).toEqual(f.finish.mock.calls[0]?.[0])
      expect(f.flow.status()).toMatchObject({ kind: 'confirmed', receipt: { xp: 565, totalXp: 565 } })
    } finally { f.destroy() }
  })

  it('never submits an offline finish even after successful online authorization', async () => {
    const f = await fixture()
    try {
      f.session.start(track, setup)
      await f.allow()
      await vi.waitFor(() => expect(f.flow.isStartPending(requireFixture(f.session.snapshot().runId))).toBe(false))
      f.disconnect()
      f.flow.observe(f.terminal())
      expect(f.flow.status()).toMatchObject({ kind: 'unavailable' })
      expect(f.finish).not.toHaveBeenCalled()
      expect(f.flow.diagnostics()?.recent).toMatchObject([{ status: 'offline', playerTime: 20 }])
      expect(f.flow.diagnostics()?.recent[0]).not.toHaveProperty('receipt')
    } finally { f.destroy() }
  })
})
