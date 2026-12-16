import { expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { digest } from '../../src/tracks/trackBackup.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { MAX_VERIFIER_REQUEST_BYTES } from '../../src/verification/verifierServiceContract.js'
import { verifierServiceHandler } from '../../src/verification/verifierService.js'
import type { VerifiedProof } from '../../src/verification/replayWorker.js'

const now = 1_800_000_000_000
const content = '{}'
const session = { sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', userId: '111',
  trackId: digest('track'), revision: digest(content), physicsVersion: digest('physics'),
  issuedAt: now, expiresAt: now + 900_000, setup: { car: 'blue' as const, laps: 1, seed: 7 } }
const input = { session, userId: '111', content, raw: '{}', receivedAt: now + 60_000 }
const ctx = { error: vi.fn() } as unknown as InvocationContext
function request(raw: string | Uint8Array, headers?: HeadersInit): HttpRequest {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw
  return { method: 'POST', headers: new Headers(headers), body: new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(bytes); controller.close() },
  }) } as unknown as HttpRequest
}

it('rejects invalid internal descriptors and oversized requests before worker admission', async () => {
  const verify = vi.fn()
  const handler = verifierServiceHandler({ verify })
  for (const value of [{ ...input, userId: '222' }, { ...input, result: 1 },
    { ...input, session: { ...session, setup: { ...session.setup, seed: -1 } } },
    { ...input, receivedAt: session.expiresAt }]) {
    expect((await handler(request(JSON.stringify(value)), ctx)).status).toBe(400)
  }
  expect((await handler(request('{'), ctx)).status).toBe(400)
  expect((await handler(request(new Uint8Array([255])), ctx)).status).toBe(400)
  expect((await handler(request('{}', { 'content-length': String(MAX_VERIFIER_REQUEST_BYTES + 1) }), ctx)).status).toBe(413)
  expect(verify).not.toHaveBeenCalled()
})

it('separates definitive proof rejection from infrastructure failure', async () => {
  const verify = vi.fn()
  const handler = verifierServiceHandler({ verify })
  verify.mockRejectedValueOnce(new ReplayProofRejected('Replay ended before finish.'))
  expect(await handler(request(JSON.stringify(input)), ctx)).toMatchObject({
    status: 422, jsonBody: { kind: 'rejected', reason: 'Replay ended before finish.' },
  })
  verify.mockRejectedValueOnce(new Error('secret track data'))
  expect(await handler(request(JSON.stringify(input)), ctx)).toMatchObject({
    status: 503, jsonBody: { error: 'Race verification temporarily unavailable.' },
  })
  expect(ctx.error).toHaveBeenCalledWith('Isolated replay verification failed', expect.stringMatching(/^TF_BACKEND_EXCEPTION_V1 .*"errorType":"Error"/))
  expect(ctx.error).toHaveBeenCalledWith('TF_OPERATION_FAILURE_V1 request service-error')
  expect(JSON.stringify(vi.mocked(ctx.error).mock.calls)).not.toContain('secret track data')
  expect(verify).toHaveBeenCalledWith(input)
})

it('rejects overload before reading a third body and releases slots after failures', async () => {
  const releases: Array<(reason: Error) => void> = []
  const verify = vi.fn(() => new Promise<VerifiedProof>((_resolve, reject) => releases.push(reject)))
  const handler = verifierServiceHandler({ verify })
  const first = handler(request(JSON.stringify(input)), ctx)
  const second = handler(request(JSON.stringify(input)), ctx)
  try {
    expect((await handler(request('invalid'), ctx)).status).toBe(429)
    await vi.waitFor(() => expect(releases).toHaveLength(2))
  } finally {
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    for (const release of releases) release(new Error('worker failure'))
    await Promise.all([first, second])
  }
  expect((await handler(request('invalid'), ctx)).status).toBe(400)
})


it('accepts only strictly bound Cup setup descriptors at the trusted worker boundary', async () => {
  const verify = vi.fn().mockRejectedValue(new ReplayProofRejected('Incomplete.'))
  const handler = verifierServiceHandler({ verify })
  const cup = { attemptId: session.sessionId, revision: digest('cup'), roundIndex: 0, lighting: 'night', weather: 'snowstorm' }
  const candidate = { ...input, session: { ...session, setup: { ...session.setup, cup } } }
  expect((await handler(request(JSON.stringify(candidate)), ctx)).status).toBe(422)
  expect(verify).toHaveBeenCalledWith(candidate)
  for (const invalid of [{ ...cup, roundIndex: 12 }, { ...cup, weather: 'bad' }, { ...cup, time: 1 }]) {
    const changed = { ...candidate, session: { ...session, setup: { ...session.setup, cup: invalid } } }
    expect((await handler(request(JSON.stringify(changed)), ctx)).status).toBe(400)
  }
  expect((await handler(request(JSON.stringify({ ...candidate, session: { ...session, setup: { ...session.setup, cup, laps: 6 } } })), ctx)).status).toBe(400)
})
