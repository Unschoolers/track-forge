import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { RankedProofFailure } from '@/application/progression/rankedProofFailure'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'

const identity = () => ({ requestCredential: vi.fn(async () => 'google-id-token'), clearCredentialState: vi.fn(async () => undefined) })
const request = { trackId: 'a'.repeat(64), revision: 'b'.repeat(64), car: 'blue' as const }
const issuedAt = 1_800_000_000_000
const session = { ...request, sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55',
  physicsVersion: 'c'.repeat(64), setup: { car: 'blue', laps: 1, seed: 7 }, issuedAt, expiresAt: issuedAt + 900_000 }
const receipt = { leaderboardId: 'd'.repeat(64), timeMicros: 2_000_000 }
const account = (userId = '111') => Response.json({ userId, progress: null })

async function fixture() {
  const fetcher = vi.fn<typeof fetch>(async () => account())
  const client = new CloudProgressClient('https://game.example/api', identity(), fetcher)
  await client.signIn()
  return { client, fetcher }
}
it('issues a bound session and sends only canonical input controls with the existing bearer', async () => {
  const { client, fetcher } = await fixture()
  fetcher.mockResolvedValueOnce(Response.json(session, { status: 201 }))
  const ticket = await client.issueRankedRace(request)
  expect(ticket).toMatchObject({ owner: '111', session: { sessionId: session.sessionId, setup: session.setup } })
  expect(fetcher).toHaveBeenLastCalledWith('https://game.example/api/trackforge/ranked/sessions',
    expect.objectContaining({ method: 'POST', credentials: 'omit', body: JSON.stringify(request),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer google-id-token', 'X-TrackForge-Shop': '2' } }))
  fetcher.mockResolvedValueOnce(Response.json(receipt))
  await expect(client.submitRankedRace(ticket, [[60, 0, 1, 0, 0], [60, 0, 1, 0, 0]])).resolves.toEqual(receipt)
  expect(fetcher).toHaveBeenLastCalledWith(`https://game.example/api/trackforge/ranked/sessions/${session.sessionId}/proof`,
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[120, 0, 1, 0, 0]] }) }))
})
it('rejects invalid session setup, mismatched revision and invalid receipts', async () => {
  const { client, fetcher } = await fixture()
  for (const value of [{ ...session, revision: 'e'.repeat(64) }, { ...session, expiresAt: issuedAt + 1 },
    { ...session, setup: { ...session.setup, seed: -1 } }, { ...session, setup: { ...session.setup, laps: 2 } },
    { ...session, setup: { ...session.setup, car: 'red' } }]) {
    fetcher.mockResolvedValueOnce(Response.json(value))
    await expect(client.issueRankedRace(request)).rejects.toMatchObject({ category: 'invalid-payload' })
  }
  fetcher.mockResolvedValueOnce(Response.json(session))
  const ticket = await client.issueRankedRace(request)
  const calls = fetcher.mock.calls.length
  await expect(client.submitRankedRace(ticket, [[MAX_REPLAY_TICKS + 1, 0, 1, 0, 0]])).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(calls)
  fetcher.mockResolvedValueOnce(Response.json({ ...receipt, timeMicros: -1 }))
  await expect(client.submitRankedRace(ticket, [[120, 0, 1, 0, 0]])).rejects.toMatchObject({ category: 'invalid-payload' })
})
it('never automatically retries issuance or proof writes and never submits a stale account ticket', async () => {
  const { client, fetcher } = await fixture()
  fetcher.mockResolvedValueOnce(new Response('', { status: 503 }))
  const calls = fetcher.mock.calls.length
  await expect(client.issueRankedRace(request)).rejects.toBeInstanceOf(CloudHttpError)
  expect(fetcher).toHaveBeenCalledTimes(calls + 1)
  fetcher.mockResolvedValueOnce(Response.json(session))
  const ticket = await client.issueRankedRace(request)
  fetcher.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.submitRankedRace(ticket, [[120, 0, 1, 0, 0]])).rejects.toMatchObject({ category: 'conflict', status: 409 })
  await client.signOut()
  fetcher.mockResolvedValueOnce(account('222'))
  await client.signIn()
  const switched = fetcher.mock.calls.length
  await expect(client.submitRankedRace(ticket, [[120, 0, 1, 0, 0]])).rejects.toThrow('Account changed')
  expect(fetcher).toHaveBeenCalledTimes(switched)
})
it('discards a delayed issuance response after account sign-out', async () => {
  const { client, fetcher } = await fixture()
  let resolve!: (response: Response) => void
  fetcher.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const pending = client.issueRankedRace(request)
  await client.signOut()
  resolve(Response.json(session))
  await expect(pending).rejects.toThrow('Account changed')
})

it('keeps owned ghost tickets on the separate verification route and rejects cross-scope submission locally', async () => {
  const { client, fetcher } = await fixture()
  fetcher.mockResolvedValueOnce(Response.json(session))
  const ticket = await client.issueOwnedGhostRace(request)
  expect(ticket.scope).toBe('owned')
  expect(fetcher).toHaveBeenLastCalledWith('https://game.example/api/trackforge/ghost-verification/sessions', expect.objectContaining({ method: 'POST' }))
  const controls = [[120, 0, 1, 0, 0]] as const
  const calls = fetcher.mock.calls.length
  await expect(client.submitRankedRace(ticket, controls)).rejects.toThrow('scope changed')
  expect(fetcher).toHaveBeenCalledTimes(calls)
  fetcher.mockResolvedValueOnce(Response.json(receipt))
  await expect(client.submitOwnedGhostRace(ticket, controls)).resolves.toEqual(receipt)
  expect(fetcher).toHaveBeenLastCalledWith(`https://game.example/api/trackforge/ghost-verification/sessions/${session.sessionId}/proof`,
    expect.objectContaining({ method: 'POST' }))
})

it.each(['public', 'owned'] as const)('preserves typed and bounded failure reasons for the %s proof route', async scope => {
  const { client, fetcher } = await fixture()
  fetcher.mockResolvedValueOnce(Response.json(session))
  const ticket = await (scope === 'owned' ? client.issueOwnedGhostRace(request) : client.issueRankedRace(request))
  const controls = [[120, 0, 1, 0, 0]] as const
  const submit = () => scope === 'owned' ? client.submitOwnedGhostRace(ticket, controls) : client.submitRankedRace(ticket, controls)
  const calls = fetcher.mock.calls.length
  const failures = [
    { status: 409, reason: 'verification-in-progress', retryable: true },
    { status: 429, reason: 'verification-busy', retryable: true },
    { status: 409, reason: 'session-expired', retryable: false },
    { status: 409, reason: 'proof-rejected', retryable: false },
    { status: 429, reason: 'attempts-exhausted', retryable: false },
  ]
  for (const { status, reason, retryable } of failures) {
    fetcher.mockResolvedValueOnce(Response.json({ error: 'Server wording may change.', reason }, { status }))
    await expect(submit()).rejects.toMatchObject({
      status, cause: expect.objectContaining({ reason, retryable }),
    })
  }
  for (const reason of ['constructor', 'unexpected-reason', 'verification-busy']) {
    fetcher.mockResolvedValueOnce(Response.json({ reason }, { status: 409 }))
    const submission = submit()
    await expect(submission).rejects.toMatchObject({ category: 'conflict' })
    await expect(submission).rejects.not.toHaveProperty('cause')
  }
  fetcher.mockResolvedValueOnce(Response.json({ reason: 'verification-in-progress' }, { status: 409 }))
  await expect(submit()).rejects.toMatchObject({ cause: expect.any(RankedProofFailure) })
  const sent = fetcher.mock.calls.slice(calls).map(([, init]) => init?.body)
  expect(sent).toHaveLength(failures.length + 4)
  expect(new Set(sent)).toEqual(new Set([JSON.stringify({ version: 1, sessionId: session.sessionId, controls })]))
})
