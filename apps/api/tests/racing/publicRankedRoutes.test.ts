import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { getConfig } from '../../src/infrastructure/config.js'
import { gameUser, registeredGameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/http.js'
import { publicRankedRace } from '../../src/racing/publicRankedRaceFactory.js'
import { ownedTrackRace } from '../../src/racing/ownedTrackRaceFactory.js'
import { RankedProofHttpError } from '../../src/racing/rankedProofHttpError.js'
import { rankedSubmissionHandler } from '../../src/racing/publicRankedRoutes.js'
import { MAX_REPLAY_BYTES } from '../../src/verification/replayContract.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/auth/auth.js', () => { const gameUser = vi.fn(); return { gameUser, registeredGameUser: vi.fn((...args: unknown[]) => gameUser(...args)) } })
vi.mock('../../src/racing/publicRankedRaceFactory.js', () => ({ publicRankedRace: vi.fn() }))
vi.mock('../../src/racing/ownedTrackRaceFactory.js', () => ({ ownedTrackRace: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const context = { error: vi.fn() } as unknown as InvocationContext
const trackId = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const sessionId = 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55'
const input = { trackId, revision, car: 'blue' }
const proof = JSON.stringify({ version: 1, sessionId, controls: [[120, 0, 1, 0, 0]] })
function request(raw: string | Uint8Array, options: { method?: string; headers?: HeadersInit; id?: string } = {}): HttpRequest {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw
  return {
    method: options.method ?? 'POST', headers: new Headers(options.headers),
    params: { sessionId: options.id ?? sessionId },
    body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } }),
  } as unknown as HttpRequest
}
function enabled() {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  const issue = vi.fn(async () => ({ sessionId, trackId, revision, setup: { car: 'blue', laps: 1, seed: 7 } }))
  const submit = vi.fn(async () => ({ leaderboardId: 'c'.repeat(64), timeMicros: 2_000_000 }))
  vi.mocked(publicRankedRace).mockReturnValue({ issue, submit } as unknown as ReturnType<typeof publicRankedRace>)
  return { issue, submit }
}

it.each([undefined, 'false', 'TRUE'])('is disabled before authentication and storage unless explicitly enabled: %s', async flag => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', flag)
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(503)
  expect((await rankedSubmissionHandler('submit')(request(proof), context)).status).toBe(503)
  expect(gameUser).not.toHaveBeenCalled()
  expect(publicRankedRace).not.toHaveBeenCalled()
  expect(context.error).not.toHaveBeenCalled()
})

it('also respects the main cloud switch and validates origins before processing', async () => {
  enabled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(503)
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  const denied = request('', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })
  expect((await rankedSubmissionHandler('issue')(denied, context)).status).toBe(403)
  const allowed = request('', { method: 'OPTIONS', headers: { origin: 'https://game.example' } })
  expect(await rankedSubmissionHandler('issue')(allowed, context)).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': 'https://game.example' } })
  expect(gameUser).not.toHaveBeenCalled()
})

it('requires authentication and refuses non-POST methods before invoking the coordinator', async () => {
  const { issue, submit } = enabled()
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign-in required.'))
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(401)
  expect((await rankedSubmissionHandler('submit')(request(proof, { method: 'GET' }), context)).status).toBe(405)
  expect(issue).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

it('issues only the exact setup for the authenticated account and forwards the original proof', async () => {
  const { issue, submit } = enabled()
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(201)
  expect(issue).toHaveBeenCalledExactlyOnceWith('111', trackId, revision, 'blue')
  expect(await rankedSubmissionHandler('submit')(request(proof), context)).toMatchObject({ status: 200, jsonBody: { leaderboardId: 'c'.repeat(64), timeMicros: 2_000_000 } })
  expect(submit).toHaveBeenCalledExactlyOnceWith('111', sessionId, proof)
})

it('rejects client-supplied authority fields, invalid IDs and malformed or excessive bodies', async () => {
  const { issue, submit } = enabled()
  for (const value of [{ ...input, userId: '222' }, { ...input, laps: 2 }, { ...input, seed: 3 }, { ...input, car: 'purple' }, { ...input, revision: 'old' }]) {
    expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(value)), context)).status).toBe(400)
  }
  expect((await rankedSubmissionHandler('issue')(request('{'), context)).status).toBe(400)
  expect((await rankedSubmissionHandler('issue')(request(new Uint8Array([255])), context)).status).toBe(400)
  expect((await rankedSubmissionHandler('issue')(request('x'.repeat(513)), context)).status).toBe(413)
  expect((await rankedSubmissionHandler('submit')(request(proof, { id: 'not-a-session' }), context)).status).toBe(400)
  expect((await rankedSubmissionHandler('submit')(request(proof, { headers: { 'content-length': String(MAX_REPLAY_BYTES + 1) } }), context)).status).toBe(413)
  expect((await rankedSubmissionHandler('submit')(request('x'.repeat(MAX_REPLAY_BYTES + 1)), context)).status).toBe(413)
  expect(issue).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

it.each(['public', 'owned'] as const)('preserves retry and rejection reasons for the %s proof route without logging proof contents', async scope => {
  const { submit } = enabled()
  vi.mocked(ownedTrackRace).mockImplementation(publicRankedRace)
  const handler = rankedSubmissionHandler('submit', scope)
  submit.mockRejectedValueOnce(new RankedProofHttpError(409, 'Verification already in progress.', 'verification-in-progress'))
  expect(await handler(request(proof), context)).toMatchObject({ status: 409, jsonBody: { reason: 'verification-in-progress' } })
  submit.mockRejectedValueOnce(new RankedProofHttpError(429, 'Quota reached.', 'attempts-exhausted'))
  const exhausted = await handler(request(proof), context)
  expect(exhausted).toMatchObject({ status: 429, jsonBody: { reason: 'attempts-exhausted' } })
  expect(exhausted.headers).not.toHaveProperty('Retry-After')
  submit.mockRejectedValueOnce(new Error(proof))
  expect(await handler(request(proof), context)).toMatchObject({ status: 503, jsonBody: { error: 'Ranked racing temporarily unavailable.' } })
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Ranked submission unavailable', expect.stringContaining('"errorType":"Error"'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain(sessionId)
})

it.each(['public', 'owned'] as const)('logs a verifier outage safely for the %s proof route', async scope => {
  const { submit } = enabled()
  vi.mocked(ownedTrackRace).mockImplementation(publicRankedRace)
  submit.mockRejectedValueOnce(new VerifierUnavailable('workerTimeout'))

  expect(await rankedSubmissionHandler('submit', scope)(request(proof), context)).toMatchObject({
    status: 503, jsonBody: { error: 'Race verification temporarily unavailable.' },
  })
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Ranked submission unavailable',
    expect.stringContaining('"message":"Local replay worker timed out."'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain(sessionId)
})

it('sheds excess ranked traffic before authentication and releases capacity on failure', async () => {
  const { submit, issue } = enabled()
  const releases: Array<() => void> = []
  const receipt = { leaderboardId: 'c'.repeat(64), timeMicros: 2_000_000 }
  submit.mockImplementationOnce(() => new Promise(resolve => releases.push(() => resolve(receipt))))
  submit.mockImplementationOnce(() => new Promise((_resolve, reject) => releases.push(() => reject(new HttpError(503, 'Worker failed.')))))
  const handler = rankedSubmissionHandler('submit')
  const first = handler(request(proof), context)
  const second = handler(request(proof), context)
  try {
    expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(429)
    expect(await handler(request(proof), context)).toMatchObject({
      status: 429, headers: { 'Retry-After': '1', 'Access-Control-Expose-Headers': 'Retry-After' }, jsonBody: { reason: 'verification-busy' },
    })
    expect(gameUser).toHaveBeenCalledTimes(2)
    expect(issue).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    releases[1]?.()
    expect((await second).status).toBe(503)
    expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(201)
  } finally {
    // Always drain the admitted requests, even when an assertion fails.
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    for (const release of releases) release()
    await Promise.all([first, second])
  }
  expect((await first).status).toBe(200)
})

it('uses owned revision proof routes independently of the public ranked switch', async () => {
  const { issue, submit } = enabled()
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', 'false')
  vi.mocked(ownedTrackRace).mockReturnValue({ issue, submit } as unknown as ReturnType<typeof ownedTrackRace>)
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(503)
  expect((await rankedSubmissionHandler('issue', 'owned')(request(JSON.stringify(input)), context)).status).toBe(201)
  expect((await rankedSubmissionHandler('submit', 'owned')(request(proof), context)).status).toBe(200)
  expect(ownedTrackRace).toHaveBeenCalledTimes(2)
  expect(publicRankedRace).not.toHaveBeenCalled()
  expect(issue).toHaveBeenCalledExactlyOnceWith('111', trackId, revision, 'blue')
  expect(submit).toHaveBeenCalledExactlyOnceWith('111', sessionId, proof)
})


it('denies guest public ranked requests before race factory while preserving private owned-track authentication', async () => {
  enabled()
  vi.mocked(registeredGameUser).mockRejectedValue(new HttpError(403, 'Secure your account.'))
  expect((await rankedSubmissionHandler('issue')(request(JSON.stringify(input)), context)).status).toBe(403)
  expect((await rankedSubmissionHandler('submit')(request(proof), context)).status).toBe(403)
  expect(publicRankedRace).not.toHaveBeenCalled()
  const issue = vi.fn(async () => ({ sessionId }))
  vi.mocked(ownedTrackRace).mockReturnValue({ issue } as unknown as ReturnType<typeof ownedTrackRace>)
  expect((await rankedSubmissionHandler('issue', 'owned')(request(JSON.stringify(input)), context)).status).toBe(201)
  expect(issue).toHaveBeenCalledOnce()
})
