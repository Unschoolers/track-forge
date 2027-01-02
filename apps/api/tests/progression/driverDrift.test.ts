import { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DRIVER_XP } from '@/domain/progression/driverXp'
import { claimableRewards } from '@/domain/progression/quests'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { circuit, road, sprint, street, type Layout } from '@/domain/race/driftLayouts'
import { DRIFT_PUBLICATION_PROOF_VERSION, type DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { ReplayControls } from '@/domain/race/replayContract'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { driftSprintInputs, type DriftSegment } from '../../../../tests/fixtures/driftInputs'
import { gameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/http.js'
import { verifyDriverDriftFinish, verifyDriverDriftLayout } from '../../src/marketplace/driftPublicationWorker.js'
import type * as DriftWorker from '../../src/marketplace/driftPublicationWorker.js'
import { driverDriftHandler } from '../../src/progression/driverDriftRoutes.js'
import { DRIVER_SESSION_MS, emptyDriverProgress, issueDriverRace } from '../../src/progression/driverProgress.js'
import { createProgress, publicProgress } from '../../src/progression/progress.js'
import { changeProgress, type StoredProgress } from '../../src/progression/repository.js'

const { players, writes } = vi.hoisted(() => ({
  players: new Map<string, StoredProgress>(),
  writes: vi.fn(),
}))

vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({
  item: (id: string, owner: string) => ({
    async read() {
      if (id !== 'progress' || !players.has(owner)) throw Object.assign(new Error('Not found'), { code: 404 })
      return { resource: structuredClone(players.get(owner)) }
    },
    async replace(progress: StoredProgress, options: { accessCondition: { condition: string } }) {
      const before = players.get(owner)
      if (before?._etag !== options.accessCondition.condition) throw Object.assign(new Error('ETag changed'), { code: 412 })
      if (progress.userId !== owner || progress.id !== id) throw new Error('Partition mismatch')
      writes(progress)
      const next = { ...structuredClone(progress), _etag: String(progress.revision) }
      players.set(owner, next)
      return { resource: next }
    },
  }),
}) }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/marketplace/driftPublicationWorker.js', async () => {
  const path = new URL('../../dist/apps/api/src/marketplace/driftPublicationWorker.js', import.meta.url).href
  const worker: typeof DriftWorker = await import(path)
  return { ...worker, verifyDriverDriftFinish: vi.fn(worker.verifyDriverDriftFinish),
    verifyDriverDriftLayout: vi.fn(worker.verifyDriverDriftLayout) }
})

const owner = '111'
const other = '222'
const now = Date.UTC(2026, 10, 29)
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' }
const context = new InvocationContext()
const straight: Layout = { routeKind: 'point-to-point', laps: 1, seconds: 25,
  points: street([{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 950, y: 0 }, { x: 1500, y: 0 }]) }

function request(body: unknown) {
  return new HttpRequest({ method: 'POST', url: config.cosmosEndpoint, body: { string: JSON.stringify(body) } })
}

function wireLayout({ routeKind, laps, seconds, points }: Layout) {
  return { routeKind, laps, seconds, points: points.map(({ x, y }) => ({ x, y })) }
}

function setup(layout: Layout) {
  return { layout: wireLayout(layout), car: 'blue', build: DEFAULT_DRIFT_BUILD }
}

async function authorize(layout: Layout = sprint): Promise<string> {
  const reply = await driverDriftHandler('start')(request(setup(layout)), context)
  expect(reply.status).toBe(200)
  const body = reply.jsonBody
  if (!body || typeof body !== 'object' || !('raceId' in body) || typeof body.raceId !== 'string')
    throw new Error('Expected a Solo Drift race ID.')
  return body.raceId
}

function record(layout: Layout, segments: readonly DriftSegment[], recoverAtStart = false): DriftPublicationProof {
  const controls = new ReplayControls()
  const car = 'blue'
  let run = startDriftRun(road(layout), car, layout.laps, layout.seconds)
  for (const [count, steering, brake] of segments) {
    for (let index = 0; index < count && run.status === 'driving'; index++) {
      const braking = index < brake
      controls.append(steering, 1, braking, recoverAtStart && run.ticks === 0)
      run = stepDriftRun(run, { steering, throttle: 1, braking })
    }
  }
  expect(run.status).toBe('finished')
  return { car, build: DEFAULT_DRIFT_BUILD, controls: controls.snapshot(), version: DRIFT_PUBLICATION_PROOF_VERSION }
}

function readPlayer(ownerId = owner): StoredProgress {
  const player = players.get(ownerId)
  if (!player) throw new Error('Missing player fixture.')
  return player
}

beforeEach(() => {
  players.clear()
  const race = issueDriverRace(emptyDriverProgress(), {
    course: 'v3:0000000000000000', masteryEligible: true, car: 'red', difficulty: 'normal', mode: 'normal', personalGhost: false,
  }, now)
  players.set(owner, { ...createProgress(owner, now), _etag: '1', paintSequence: 1, driverProgress: race })
  players.set(other, { ...createProgress(other, now), _etag: '1', paintSequence: 1 })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('COSMOSDB_ENDPOINT', config.cosmosEndpoint)
  vi.stubEnv('TRACKFORGE_COSMOS_DATABASE_ID', config.databaseId)
  vi.stubEnv('TRACKFORGE_GOOGLE_CLIENT_ID', config.googleClientId)
  vi.mocked(gameUser).mockResolvedValue(owner)
  vi.spyOn(Date, 'now').mockReturnValue(now)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('awards the packaged replay result once across concurrent finishes and retained receipt retries', async () => {
  const race = readPlayer().driverProgress
  const raceId = await authorize()
  const proof = record(sprint, driftSprintInputs)
  const finish = { raceId, layout: wireLayout(sprint), proof }
  const send = driverDriftHandler('finish')
  const course = driftMasteryCourse(sprint)

  // A normal account write retains the pending ticket in the live document.
  await changeProgress(config, owner, current => ({ ...current, profileAvatarId: null }), undefined, now)
  vi.mocked(Date.now).mockReturnValue(now + 9_000)
  expect((await send(request(finish), context)).status).toBe(400)
  expect(readPlayer().soloDrift?.active?.raceId).toBe(raceId)
  vi.mocked(Date.now).mockReturnValue(now + 15_000)
  // A tape must end exactly on the finish, even inside a compressed input segment.
  const extended = proof.controls.map(([count, ...input], index) =>
    [index === proof.controls.length - 1 ? count + 1 : count, ...input])
  expect((await send(request({ ...finish, proof: { ...proof, controls: extended } }), context)).status).toBe(400)
  expect(readPlayer().soloDrift?.active?.raceId).toBe(raceId)
  const mastery = { stars: 3, bestScore: 1130, soloBests: { blue: 1130 }, clean: true, skill: true }
  const result = { raceId, course, car: 'blue', score: 1130, stars: 3, newStars: 3, xp: 3 * DRIVER_XP.masteryStar, mastery }
  const responses = await Promise.all([send(request(finish), context), send(request(finish), context)])
  expect(responses).toMatchObject([{ status: 200, jsonBody: result }, { status: 200, jsonBody: result }])
  expect(writes).toHaveBeenCalledTimes(3)
  expect(readPlayer().driverProgress).toEqual({ ...race, totalXp: result.xp,
    driftMastery: { [course]: mastery } })
  expect(readPlayer().ledger.weekly.featured?.drift).toBeGreaterThanOrEqual(1)
  expect(readPlayer().ledger.weekly.counts).toMatchObject({ finish: 1, ghost: 0 })
  const progressBeforeRetry = readPlayer().ledger
  expect(readPlayer().soloDrift?.active).toBeUndefined()
  expect(publicProgress(readPlayer())).not.toHaveProperty('soloDrift')
  expect(publicProgress(readPlayer())).not.toHaveProperty('tuningUsage')
  const usage = [{ car: 'blue', mode: 'drift', tuning: proof.build, at: now + 15_000 }]
  expect(readPlayer().tuningUsage).toEqual(usage)

  const verifyCount = vi.mocked(verifyDriverDriftFinish).mock.calls.length
  vi.mocked(Date.now).mockReturnValue(now + DRIVER_SESSION_MS)
  expect(await send(request(finish), context)).toMatchObject({ status: 200, jsonBody: result })
  expect((await send(request({ ...finish, proof: { ...proof, controls: [[1, 0, 1, 0, 0]] } }), context)).status).toBe(409)
  expect(readPlayer().ledger).toEqual(progressBeforeRetry)
  expect(readPlayer().tuningUsage).toEqual(usage)
  expect(verifyDriverDriftFinish).toHaveBeenCalledTimes(verifyCount)
  expect(writes).toHaveBeenCalledTimes(3)
})

it('counts every scoring Solo finish and only strict improvements on both quest boards', async () => {
  const send = driverDriftHandler('finish')
  const course = driftMasteryCourse(straight)
  const proof = record(straight, [[323, 0, 0], [200, 1, 6]])
  const objectives = { clean: true, skill: true, hunterPoints: 1 }
  // Isolate quest progression from the replay worker exercised above.
  for (const [score, finishes, improvements] of [[25, 1, 0], [30, 2, 1], [30, 3, 1], [25, 4, 1], [33, 5, 2]] as const) {
    vi.mocked(verifyDriverDriftLayout).mockResolvedValueOnce(course)
    vi.mocked(verifyDriverDriftFinish).mockResolvedValueOnce({ course, score, elapsedMs: 6_000, objectives })
    const raceId = await authorize(straight)
    vi.mocked(Date.now).mockReturnValue(Date.now() + 10_000)
    const reply = await send(request({ raceId, layout: wireLayout(straight), proof }), context)
    expect(reply.status).toBe(200)
    const { daily, weekly } = readPlayer().ledger
    expect(daily.counts).toMatchObject({ finish: Math.min(3, finishes), ghost: Math.min(1, improvements) })
    expect(weekly.counts).toMatchObject({ finish: finishes, ghost: improvements, win: 0, multiplayer: 0 })
  }
  const { daily, weekly } = readPlayer().ledger
  expect(claimableRewards(daily, 'daily')).toEqual(['drift', 'finish', 'ghost'])
  expect(weekly.featured?.drift).toBe(5)
})

it('withholds only the clean objective after recovery on an otherwise identical run', async () => {
  const raceId = await authorize()
  const proof = record(sprint, driftSprintInputs, true)
  vi.mocked(Date.now).mockReturnValue(now + 15_000)
  const reply = await driverDriftHandler('finish')(request({ raceId, layout: wireLayout(sprint), proof }), context)
  expect(reply).toMatchObject({ status: 200, jsonBody: { score: 1130, stars: 2, xp: 500, mastery: { skill: true } } })
  expect(readPlayer().driverProgress?.driftMastery?.[driftMasteryCourse(sprint)]).not.toHaveProperty('clean')
})

it('rejects wrong owner, expired or superseded tickets and changed setup before replay', async () => {
  const raceId = await authorize()
  const proof = record(sprint, driftSprintInputs)
  const finish = { raceId, layout: wireLayout(sprint), proof }
  const send = driverDriftHandler('finish')
  vi.mocked(gameUser).mockResolvedValueOnce(other)
  expect((await send(request(finish), context)).status).toBe(409)
  expect((await send(request({ ...finish, layout: { ...finish.layout, seconds: 24 } }), context)).status).toBe(409)
  expect((await send(request({ ...finish, proof: { ...proof, car: 'red' } }), context)).status).toBe(409)
  expect((await send(request({ ...finish, proof: { ...proof, build: { ...proof.build, steering: 4 } } }), context)).status).toBe(409)
  const replacement = await authorize(circuit)
  expect((await send(request(finish), context)).status).toBe(409)
  vi.mocked(Date.now).mockReturnValue(now + DRIVER_SESSION_MS)
  const expired = { ...finish, raceId: replacement, layout: wireLayout(circuit) }
  expect((await send(request(expired), context)).status).toBe(409)
  expect(verifyDriverDriftFinish).not.toHaveBeenCalled()
  expect(readPlayer(other).soloDrift).toBeUndefined()
  expect(readPlayer().driverProgress?.totalXp).toBe(0)
})

it('accepts a verified custom zero-score finish without granting XP or mastery', async () => {
  const raceId = await authorize(straight)
  const finish = { raceId, layout: wireLayout(straight), proof: record(straight, [[1200, 0, 0]]) }
  const send = driverDriftHandler('finish')
  vi.mocked(Date.now).mockReturnValue(now + 20_000)
  const partial = { ...finish, proof: { ...finish.proof, controls: [[1, 0, 1, 0, 0]] } }
  expect((await send(request(partial), context)).status).toBe(400)
  expect((await send(request({ ...finish, score: 9999 }), context)).status).toBe(400)
  expect(await send(request(finish), context)).toMatchObject({
    status: 200, jsonBody: { raceId, course: driftMasteryCourse(straight), car: 'blue', score: 0, stars: 0, newStars: 0, xp: 0 },
  })
  expect(readPlayer().ledger.weekly.featured).toBeUndefined()
  expect(readPlayer().ledger.daily.featured).toBeUndefined()
  expect(readPlayer().ledger.daily.counts).toMatchObject({ finish: 0, ghost: 0 })
  expect(readPlayer().ledger.weekly.counts).toMatchObject({ finish: 0, ghost: 0 })
  expect(readPlayer().driverProgress).not.toHaveProperty('driftMastery')
  expect(readPlayer().soloDrift?.active).toBeUndefined()
})

it('requires authentication and rejects invalid rules, geometry and build before storing a ticket', async () => {
  const send = driverDriftHandler('start')
  const start = setup(sprint)
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Authentication required.'))
  expect((await send(request(start), context)).status).toBe(401)
  expect((await send(request({ ...start, layout: { ...start.layout, laps: 2 } }), context)).status).toBe(400)
  expect((await send(request({ ...start, layout: { ...start.layout, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } }), context)).status).toBe(400)
  expect((await send(request({ ...start, build: { ...start.build, braking: 10 } }), context)).status).toBe(400)
  expect(writes).not.toHaveBeenCalled()
})

it('credits a scoring drift across the line on a straight without claiming a combo', async () => {
  const raceId = await authorize(straight)
  const proof = record(straight, [[323, 0, 0], [200, 1, 6]])
  vi.mocked(Date.now).mockReturnValue(now + 10_000)
  const reply = await driverDriftHandler('finish')(request({ raceId, layout: wireLayout(straight), proof }), context)
  expect(readPlayer().ledger.weekly.featured?.drift).toBe(1)
  expect(reply).toMatchObject({ status: 200, jsonBody: { score: 25, stars: 3, newStars: 3, xp: 750,
    mastery: { clean: true, skill: true, soloBests: { blue: 25 } } } })
})
