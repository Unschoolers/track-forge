import { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/http.js'

const mocks = vi.hoisted(() => ({
  gameUser: vi.fn(), gamePrincipal: vi.fn(), registeredGameUser: vi.fn(), isRehearsalOwner: vi.fn(),
  validateArcadeLevel: vi.fn(), verifyArcadeProof: vi.fn(), readArcadeCatalog: vi.fn(), readArcadeCourse: vi.fn(),
  readArcadeBoard: vi.fn(), recordArcadeBest: vi.fn(), recordArcadeQuest: vi.fn(), stageArcade: vi.fn(), readArcadeStudio: vi.fn(),
  readArcadeDraft: vi.fn(), readPublishedArcadeDrafts: vi.fn(), changeArcadePublication: vi.fn(), authorizeModerator: vi.fn(), registerHttp: vi.fn(),
  recordAdminAction: vi.fn(),
}))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: mocks.gameUser, gamePrincipal: mocks.gamePrincipal, registeredGameUser: mocks.registeredGameUser }))
vi.mock('../../src/progression/rehearsalOwner.js', () => ({ isRehearsalOwner: mocks.isRehearsalOwner }))
vi.mock('../../src/progression/featuredQuestProgress.js', () => ({ recordArcadeQuest: mocks.recordArcadeQuest }))
vi.mock('../../src/arcade/verifier.js', () => ({ validateArcadeLevel: mocks.validateArcadeLevel, verifyArcadeProof: mocks.verifyArcadeProof }))
vi.mock('../../src/arcade/store.js', () => ({ readArcadeCatalog: mocks.readArcadeCatalog, readArcadeCourse: mocks.readArcadeCourse,
  readArcadeBoard: mocks.readArcadeBoard, recordArcadeBest: mocks.recordArcadeBest, stageArcade: mocks.stageArcade,
  readArcadeStudio: mocks.readArcadeStudio, readArcadeDraft: mocks.readArcadeDraft, readPublishedArcadeDrafts: mocks.readPublishedArcadeDrafts,
  changeArcadePublication: mocks.changeArcadePublication }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: mocks.authorizeModerator }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ cosmosEndpoint: 'https://example.com/', databaseId: 'test', googleClientId: 'game-client' }) }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: mocks.registerHttp }))

const context = new InvocationContext()
const course = { kind: 'time-bomb', name: 'Bomb', revision: 'a'.repeat(64), level: { kind: 'time-bomb' } }
const run = { score: { count: 0, timeMs: 500, distance: 0, car: 'blue' }, evidence: { kind: 'time-bomb', medal: true } }
const draftKey = '6ecb7b53-7d99-4cec-9b74-372225408e06'
function request(method: 'GET' | 'POST', query = '', body?: unknown, origin?: string) {
  return new HttpRequest({
    method, url: `https://api.example/arcade?${query}`,
    headers: origin ? { origin } : {},
    ...(body === undefined ? {} : { body: { string: JSON.stringify(body) } }),
  })
}

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123456')
  mocks.gameUser.mockResolvedValue('guest_ab'.padEnd(39, '0'))
  mocks.gamePrincipal.mockResolvedValue({ userId: '123456', kind: 'registered' })
  mocks.registeredGameUser.mockResolvedValue('123456')
  mocks.isRehearsalOwner.mockResolvedValue(true)
  mocks.validateArcadeLevel.mockResolvedValue({ kind: 'time-bomb', level: course.level })
  mocks.verifyArcadeProof.mockResolvedValue(run)
  mocks.readArcadeCatalog.mockResolvedValue({ live: [] })
  mocks.readArcadeCourse.mockResolvedValue(course)
  mocks.readArcadeBoard.mockResolvedValue({ revision: course.revision, entries: [] })
  mocks.stageArcade.mockResolvedValue({ kind: 'time-bomb', name: 'Bomb', revision: 'b'.repeat(64), createdAt: 1 })
  mocks.readArcadeStudio.mockResolvedValue({ live: [], drafts: [], scheduled: [], catalogRevision: null })
  mocks.readArcadeDraft.mockResolvedValue(course)
  mocks.readPublishedArcadeDrafts.mockResolvedValue([{ draftKey, generation: 2 }])
  mocks.changeArcadePublication.mockResolvedValue(course.revision)
  mocks.authorizeModerator.mockResolvedValue(undefined)
})
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllEnvs() })

it('serves catalog, published course and board to authenticated game identities', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  expect((await arcadeHandler(request('GET'), context)).jsonBody).toEqual({ live: [] })
  expect((await arcadeHandler(request('GET', `kind=time-bomb&revision=${course.revision}`), context)).jsonBody).toEqual(course)
  expect((await arcadeHandler(request('GET', `kind=time-bomb&revision=${course.revision}&board=1`), context)).jsonBody).toEqual({ revision: course.revision, entries: [] })
  expect(mocks.gameUser).toHaveBeenCalledTimes(3)
})

it('serves a course and its board together after one authenticated course read', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const query = `kind=time-bomb&revision=${course.revision}&board=with-course`
  const result = await arcadeHandler(request('GET', query), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { course, board: { revision: course.revision, entries: [] } } })
  expect(mocks.gameUser).toHaveBeenCalledOnce()
  expect(mocks.readArcadeCatalog).not.toHaveBeenCalled()
  expect(mocks.readArcadeCourse).toHaveBeenCalledExactlyOnceWith(expect.anything(), course.kind, course.revision)
  expect(mocks.readArcadeBoard).toHaveBeenCalledExactlyOnceWith(expect.anything(), course, 'guest_ab'.padEnd(39, '0'))
})

it('keeps the combined course readable when only its board is unavailable', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const log = vi.spyOn(context, 'error').mockImplementation(() => undefined)
  mocks.readArcadeBoard.mockRejectedValueOnce(new Error('Records unavailable.'))
  const result = await arcadeHandler(request('GET', `kind=time-bomb&revision=${course.revision}&board=with-course`), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { course, board: null } })
  expect(log).toHaveBeenCalledWith('Arcade leaderboard unavailable', expect.any(String))
  expect(mocks.readArcadeCourse).toHaveBeenCalledOnce()
  expect(mocks.readArcadeBoard).toHaveBeenCalledOnce()
})

it('requires authentication and a still-published revision for the combined course read', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const query = `kind=time-bomb&revision=${course.revision}&board=with-course`
  mocks.gameUser.mockRejectedValueOnce(new HttpError(401, 'Unauthorized.'))
  await expect(arcadeHandler(request('GET', query), context)).resolves.toMatchObject({ status: 401 })
  expect(mocks.readArcadeCourse).not.toHaveBeenCalled()
  mocks.readArcadeCourse.mockRejectedValueOnce(new HttpError(404, 'Arcade course not found.'))
  await expect(arcadeHandler(request('GET', query), context)).resolves.toMatchObject({ status: 404 })
  expect(mocks.readArcadeBoard).not.toHaveBeenCalled()
})

it('serves published draft generations only to the linked owner', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  mocks.gamePrincipal.mockResolvedValue({ userId: 'guest_ab'.padEnd(38, '0'), kind: 'registered' })
  mocks.isRehearsalOwner.mockResolvedValueOnce(false)
  expect((await arcadeHandler(request('GET', 'drafts=published'), context)).status).toBe(403)
  expect(mocks.readPublishedArcadeDrafts).not.toHaveBeenCalled()

  const response = await arcadeHandler(request('GET', 'drafts=published'), context)
  expect(response.jsonBody).toEqual({ published: [{ draftKey, generation: 2 }] })
  expect(mocks.readPublishedArcadeDrafts).toHaveBeenCalledWith(expect.anything(), '123456')
  expect(mocks.gameUser).not.toHaveBeenCalled()
  await expect(arcadeHandler(request('GET', 'drafts=published&kind=time-bomb'), context)).resolves.toMatchObject({ status: 400 })
})

it('stages only for the linked configured owner after validating canonical course data', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  mocks.isRehearsalOwner.mockResolvedValueOnce(false)
  const denied = await arcadeHandler(request('POST', '', { action: 'stage', name: 'Bomb', level: course.level }), context)
  expect(denied.status).toBe(403)
  expect(mocks.validateArcadeLevel).not.toHaveBeenCalled()
  const result = await arcadeHandler(request('POST', '', { action: 'stage', name: ' Bomb ', level: course.level }), context)
  expect(result.status).toBe(200)
  expect(mocks.stageArcade).toHaveBeenCalledWith(expect.anything(), '123456', { name: 'Bomb', kind: 'time-bomb', level: course.level, now: expect.any(Number) })
})

it('passes a normalized draft save identity with the validated course for the configured owner', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const result = await arcadeHandler(request('POST', '', {
    action: 'stage', name: 'Bomb', level: course.level, draftKey: draftKey.toUpperCase(), generation: Number.MAX_SAFE_INTEGER,
  }), context)
  expect(result.status).toBe(200)
  expect(mocks.stageArcade).toHaveBeenCalledWith(expect.anything(), '123456', {
    name: 'Bomb', kind: 'time-bomb', level: course.level, now: expect.any(Number), save: { draftKey, generation: Number.MAX_SAFE_INTEGER },
  })
})

it.each([
  { draftKey },
  { generation: 1 },
  { draftKey: '6ecb7b53-7d99-3cec-9b74-372225408e06', generation: 1 },
  { draftKey: '6ecb7b53-7d99-4cec-7b74-372225408e06', generation: 1 },
  { draftKey, generation: '1' },
  { draftKey, generation: 0 },
  { draftKey, generation: 1.5 },
  { draftKey, generation: Number.MAX_SAFE_INTEGER + 1 },
  { draftKey, generation: 1, extra: 'unexpected' },
])('rejects invalid Arcade draft save fields before validating the course (%j)', async (save) => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const result = await arcadeHandler(request('POST', '', { action: 'stage', name: 'Bomb', level: course.level, ...save }), context)
  expect(result.status).toBe(400)
  expect(mocks.validateArcadeLevel).not.toHaveBeenCalled()
  expect(mocks.stageArcade).not.toHaveBeenCalled()
})

it('credits a verified non-PB in its submission period when replay finishes after reset', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const proof = { version: 1, controls: [] }
  mocks.readArcadeCatalog.mockResolvedValueOnce({ live: [course] })
  const monday = Date.UTC(2026, 11, 28)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(monday - 1)
  mocks.verifyArcadeProof.mockImplementationOnce(() => {
    clock.mockReturnValue(monday)
    return run
  })
  mocks.readArcadeBoard.mockResolvedValueOnce({ revision: course.revision, entries: [], best: { ...run.score, timeMs: 450 } })
  const result = await arcadeHandler(request('POST', '', { action: 'submit', kind: 'time-bomb', revision: course.revision, proof }), context)
  expect(result.status).toBe(200)
  expect(mocks.verifyArcadeProof).toHaveBeenCalledWith(course.level, proof)
  expect(mocks.recordArcadeBest).toHaveBeenCalledWith(expect.anything(), course, '123456', run.score)
  expect(mocks.recordArcadeQuest).toHaveBeenCalledWith(expect.anything(), '123456', run.evidence, monday - 1)
  expect(result.jsonBody).toMatchObject({ best: { timeMs: 450 } })
  const injected = await arcadeHandler(request('POST', '', { action: 'submit', kind: 'time-bomb', revision: course.revision, proof, score: { timeMs: 1 } }), context)
  expect(injected.status).toBe(400)
  expect(mocks.recordArcadeBest).toHaveBeenCalledTimes(1)
  expect(mocks.recordArcadeQuest).toHaveBeenCalledTimes(1)
})

it('keeps a retry after Monday reset out of the new quest periods while posting its score', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const monday = Date.UTC(2026, 11, 28)
  vi.spyOn(Date, 'now').mockReturnValue(monday)
  mocks.readArcadeCatalog.mockResolvedValueOnce({ live: [course] })
  const body = { action: 'submit', kind: 'time-bomb', revision: course.revision, proof: {}, retryDay: monday / 86_400_000 - 1 }
  const result = await arcadeHandler(request('POST', '', body), context)
  expect(result.status).toBe(200)
  expect(mocks.recordArcadeBest).toHaveBeenCalledOnce()
  expect(mocks.recordArcadeQuest).not.toHaveBeenCalled()
})

it('rejects client medal flags, failed proofs and stale revisions before writing any progress', async () => {
  const { arcadeHandler } = await import('../../src/arcade/gameRoutes.js')
  const submit = { action: 'submit', kind: 'time-bomb', revision: course.revision, proof: { version: 1, controls: [] } }
  expect((await arcadeHandler(request('POST', '', { ...submit, medal: true }), context)).status).toBe(400)
  mocks.verifyArcadeProof.mockResolvedValueOnce(null)
  expect((await arcadeHandler(request('POST', '', submit), context)).status).toBe(400)
  mocks.verifyArcadeProof.mockResolvedValueOnce({ ...run, evidence: { kind: 'coin-rush', medal: true } })
  expect((await arcadeHandler(request('POST', '', submit), context)).status).toBe(400)
  mocks.readArcadeCatalog.mockResolvedValueOnce({ live: [{ ...course, revision: 'b'.repeat(64) }] })
  expect((await arcadeHandler(request('POST', '', submit), context)).status).toBe(409)
  expect(mocks.recordArcadeBest).not.toHaveBeenCalled()
  expect(mocks.recordArcadeQuest).not.toHaveBeenCalled()
})

it('keeps Arcade Studio behind owner auth for draft inspection and publication', async () => {
  const { createAdminArcadeHandler } = await import('../../src/arcade/adminRoutes.js')
  const adminArcadeHandler = createAdminArcadeHandler(mocks.recordAdminAction)
  const origin = 'https://unschoolers.github.io'
  expect((await adminArcadeHandler(request('GET', `draft=${course.revision}`, undefined, origin), context)).jsonBody).toEqual(course)
  expect(mocks.authorizeModerator).toHaveBeenCalledOnce()
  await adminArcadeHandler(request('POST', '', { action: 'publish', kind: 'time-bomb', expectedRevision: null, draft: 'b'.repeat(64) }, origin), context)
  expect(mocks.changeArcadePublication).toHaveBeenCalledWith(expect.anything(), {
    action: 'publish', kind: 'time-bomb', expectedRevision: null, draft: 'b'.repeat(64),
  })
  expect(mocks.recordAdminAction).toHaveBeenCalledWith(context, 'arcade-published', [course.revision])
})


it('accepts only authorized schedule operations with an observed catalog revision', async () => {
  const { createAdminArcadeHandler } = await import('../../src/arcade/adminRoutes.js')
  const adminArcadeHandler = createAdminArcadeHandler(mocks.recordAdminAction)
  const origin = 'https://unschoolers.github.io'
  const schedule = { action: 'schedule', kind: 'time-bomb', expectedRevision: null, draft: course.revision, startsAt: 2_000_000_000_000 }
  const post = (body: unknown) => adminArcadeHandler(request('POST', '', body, origin), context)
  expect((await post(schedule)).status).toBe(400)
  expect((await post({ ...schedule, startsAt: Number.MAX_SAFE_INTEGER, expectedCatalogRevision: null })).status).toBe(400)
  mocks.authorizeModerator.mockRejectedValueOnce(new Error('Access denied'))
  expect((await post({ ...schedule, expectedCatalogRevision: null })).status).not.toBe(200)
  expect(mocks.changeArcadePublication).not.toHaveBeenCalled()
  expect(mocks.recordAdminAction).not.toHaveBeenCalled()
  expect((await post({ ...schedule, expectedCatalogRevision: null })).status).toBe(200)
  expect(mocks.changeArcadePublication).toHaveBeenCalledWith(expect.anything(), { ...schedule, expectedCatalogRevision: null })
  expect(mocks.recordAdminAction).toHaveBeenCalledWith(context, 'arcade-scheduled', [course.revision])
})
