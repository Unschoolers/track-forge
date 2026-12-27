import { expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/http.js'
import { LocalVerifier } from '../../src/verification/localVerifier.js'
import { RemoteVerifier } from '../../src/verification/remoteVerifier.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { raceProofHash, replayBuildIdentity } from '../../src/verification/replayVerification.js'
import { digest } from '../../src/tracks/trackBackup.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'
import { VerifierCircuit } from '../../src/verification/verifierCircuit.js'
import { backendExceptionDetails } from '../../src/infrastructure/backendException.js'
import { decodeVerifierRequest } from '../../src/verification/verifierServiceContract.js'
import { TUNED_CUP_TUNING_REVISION } from '../../../../src/domain/race/weeklyCupConfiguration.js'

const now = 1_800_000_000_000
const content = '{}'
const session = { sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', userId: '111',
  trackId: digest('track'), revision: digest(content), physicsVersion: digest('physics'),
  issuedAt: now, expiresAt: now + 900_000, setup: { car: 'blue' as const, laps: 1, seed: 7 } }
const controls = [[120, 0, 1, 0, 0]] as const
const input: ReplayWorkerRequest = { session, userId: '111', content,
  raw: JSON.stringify({ version: 1, sessionId: session.sessionId, controls }), receivedAt: now + 60_000 }
const result: VerifiedProof = { sessionId: session.sessionId, userId: session.userId, finishedAt: input.receivedAt,
  timeMicros: 2_000_000, proofHash: raceProofHash(session, controls),
  category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
    car: 'blue', difficulty: 'normal', mode: 'time-trial', routeKind: 'point-to-point', direction: 'forward', laps: 1, build: 'stock' },
  frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: 2, x: 100, y: 0, z: 0, angle: 0, structureRunId: null }] }
const config = () => ({ url: 'https://verifier.azurewebsites.net/api/internal/replay/verify', key: 'test-key' })
const verified = () => Response.json({ kind: 'verified', result })

it('uses the authenticated remote transport and checks the exact proof and frame contract', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(verified())
  const client = new RemoteVerifier(config, send)
  expect(await client.verify(input)).toEqual(result)
  expect(send).toHaveBeenCalledWith(config().url, expect.objectContaining({
    method: 'POST', redirect: 'error', body: JSON.stringify(input),
    headers: { 'content-type': 'application/json', 'x-functions-key': config().key },
    signal: expect.any(AbortSignal),
  }))
  send.mockResolvedValueOnce(Response.json({ kind: 'verified', result: { ...result, proofHash: digest('wrong') } }))
  await expect(client.verify(input)).rejects.toMatchObject({ status: 503 })
  await expect(client.verify(input)).rejects.toMatchObject({ status: 503 })
  expect(send).toHaveBeenCalledTimes(2)
})

it('transports a validated frozen Cup build and refuses a result for a different build', async () => {
  const playerTuning = { revision: TUNED_CUP_TUNING_REVISION, allocation: { speed: 8, acceleration: 8, handling: 3, braking: 3, offroad: 3 } }
  const cup = { attemptId: session.sessionId, revision: digest('cup selection'), roundIndex: 0, lighting: 'day' as const, weather: 'clear' as const }
  const tunedSession = { ...session, setup: { ...session.setup, cup, playerTuning } }
  const tunedInput = { ...input, session: tunedSession }
  const tunedResult = { ...result, proofHash: raceProofHash(tunedSession, controls),
    category: { ...result.category, build: replayBuildIdentity(tunedSession.setup) } }
  expect(decodeVerifierRequest(JSON.stringify(tunedInput))).toEqual(tunedInput)
  expect(() => decodeVerifierRequest(JSON.stringify({ ...input, session: { ...session, setup: { ...session.setup, playerTuning } } }))).toThrow('Invalid verifier setup')
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ kind: 'verified', result: tunedResult }))
  const remote = new RemoteVerifier(config, send)
  expect(await remote.verify(tunedInput)).toEqual(tunedResult)
  expect(send).toHaveBeenCalledWith(config().url, expect.objectContaining({ body: JSON.stringify(tunedInput) }))
  send.mockResolvedValueOnce(Response.json({ kind: 'verified', result: { ...tunedResult, category: result.category } }))
  await expect(remote.verify(tunedInput)).rejects.toMatchObject({ status: 503 })
})

it('preserves only definitive rejections and sheds overload without retrying', async () => {
  let clock = now
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ kind: 'rejected', reason: 'Unfinished.' }, { status: 422 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(verified())
  const client = new RemoteVerifier(config, send, () => clock)
  await expect(client.verify(input)).rejects.toBeInstanceOf(ReplayProofRejected)
  await expect(client.verify(input)).rejects.toMatchObject({ status: 429 })
  await expect(client.verify(input)).rejects.toMatchObject({ status: 503 })
  clock += 1000
  expect(await client.verify(input)).toEqual(result)
  expect(send).toHaveBeenCalledTimes(3)
})

it('fails closed on oversized, malformed or mismatched responses and missing configuration', async () => {
  for (const response of [new Response('x', { headers: { 'content-length': '2000000' } }),
    new Response('invalid'), Response.json({ kind: 'verified', result: { ...result, frames: [] } }),
    Response.json({ kind: 'rejected', reason: 'invalid' }, { status: 500 })]) {
    const client = new RemoteVerifier(config, vi.fn<typeof fetch>().mockResolvedValue(response))
    await expect(client.verify(input)).rejects.toMatchObject({ status: 503 })
  }
  const send = vi.fn<typeof fetch>()
  const client = new RemoteVerifier(() => { throw new Error('secret') }, send)
  await expect(client.verify(input)).rejects.toMatchObject({ status: 503 })
  expect(send).not.toHaveBeenCalled()
})

it('allows a single half-open probe and ignores stale success after opening', async () => {
  let clock = now
  const circuit = new VerifierCircuit(() => clock)
  let release: (value: string) => void = () => { throw new Error('Missing fixture') }
  const delayed = circuit.run(() => new Promise<string>(resolve => { release = resolve }))
  await expect(circuit.run(async () => { throw new HttpError(503, 'failed') })).rejects.toMatchObject({ status: 503 })
  release('old success')
  expect(await delayed).toBe('old success')
  const operation = vi.fn(async () => 'ok')
  await expect(circuit.run(operation)).rejects.toMatchObject({ status: 503 })
  expect(operation).not.toHaveBeenCalled()
  clock += 15_000
  const probe = circuit.run(() => new Promise<string>(resolve => { release = resolve }))
  await expect(circuit.run(operation)).rejects.toMatchObject({ status: 503 })
  release('probe')
  expect(await probe).toBe('probe')
  expect(await circuit.run(operation)).toBe('ok')
})

it('preserves safe failure stages and upstream status without changing the public response', async () => {
  const secret = 'private-key-and-response'
  const scenarios = [
    { send: vi.fn<typeof fetch>().mockResolvedValue(new Response(secret, { status: 401 })), message: 'Verifier upstream HTTP failure.', status: 401 },
    { send: vi.fn<typeof fetch>().mockRejectedValue(new DOMException(secret, 'TimeoutError')), message: 'Verifier transport timed out.' },
    { send: vi.fn<typeof fetch>().mockRejectedValue(new Error(secret)), message: 'Verifier transport failed.' },
    { send: vi.fn<typeof fetch>().mockResolvedValue(new Response(secret)), message: 'Verifier response malformed.' },
    { send: vi.fn<typeof fetch>().mockResolvedValue(Response.json({ kind: 'verified', result: { ...result, frames: [] } })), message: 'Verifier response validation failed.' },
  ]
  for (const scenario of scenarios) {
    const client = new RemoteVerifier(config, scenario.send)
    const error = await client.verify(input).catch((failure: unknown) => failure)
    expect(error).toMatchObject({ status: 503, message: 'Race verification temporarily unavailable.' })
    const details = backendExceptionDetails(error)
    expect(details.causes?.[0]).toMatchObject({ message: scenario.message })
    expect(details.causes?.[0]?.status).toBe(scenario.status)
    expect(JSON.stringify(details)).not.toContain(secret)
    await expect(client.verify(input)).rejects.toMatchObject({ cause: { message: 'Verifier circuit open.' } })
  }
  const unconfigured = new RemoteVerifier(() => { throw new Error(secret) }, vi.fn<typeof fetch>())
  await expect(unconfigured.verify(input)).rejects.toMatchObject({ cause: { message: 'Verifier configuration invalid.' } })
})

it('validates the same proof through the local transport without Azure configuration', async () => {
  const verify = vi.fn().mockResolvedValue(result)
  const local = new LocalVerifier({ verify })
  expect(await local.verify(input)).toEqual(result)
  expect(verify).toHaveBeenCalledExactlyOnceWith(input)
  verify.mockResolvedValueOnce({ ...result, proofHash: digest('wrong') })
  await expect(local.verify(input)).rejects.toMatchObject({ status: 503, cause: { message: 'Verifier response validation failed.' } })
  verify.mockRejectedValueOnce(new ReplayProofRejected('Unfinished.'))
  await expect(local.verify(input)).rejects.toBeInstanceOf(ReplayProofRejected)
  verify.mockRejectedValueOnce(new HttpError(429, 'Busy'))
  await expect(local.verify(input)).rejects.toMatchObject({ status: 429 })
  verify.mockRejectedValueOnce(new HttpError(503, 'Race verification timed out.'))
  await expect(local.verify(input)).rejects.toMatchObject({ status: 503, cause: { message: 'Local replay worker timed out.' } })
  verify.mockRejectedValueOnce(new Error('private worker payload'))
  const failure = await local.verify(input).catch((error: unknown) => error)
  expect(backendExceptionDetails(failure).causes?.[0]?.message).toBe('Local replay worker failed.')
  expect(JSON.stringify(backendExceptionDetails(failure))).not.toContain('private worker payload')
})
