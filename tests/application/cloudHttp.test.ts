import { expect, it, vi } from 'vitest'
import { CloudHttpError, CloudHttpTransport } from '@/application/progression/cloudHttp'

const base = 'https://game.example/api'
const json = async (response: Response): Promise<unknown> => response.json()
const immediate = async () => undefined

it('retries transient reads with backoff and honors Retry-After without leaking query or bearer', async () => {
  let now = 1000
  const sleep = vi.fn(async (ms: number) => { now += ms })
  const fetcher = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Bearer secret-private-token'))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '2' } }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const transport = new CloudHttpTransport(base, fetcher, { now: () => now, random: () => .5, sleep })
  await expect(transport.send('personal-sync?key=private-track', { headers: { Authorization: 'Bearer secret-private-token' } }, json)).resolves.toEqual({ ok: true })
  expect(sleep.mock.calls).toEqual([[250, expect.any(AbortSignal)], [2000, expect.any(AbortSignal)]])
  expect(fetcher).toHaveBeenCalledTimes(3)
  const diagnostics = transport.diagnostics()
  expect(diagnostics.recent.map(event => [event.route, event.category, event.attempts])).toEqual([
    ['personal-sync', 'network', 1], ['personal-sync', 'throttled', 2], ['personal-sync', 'success', 3],
  ])
  expect(diagnostics.lastSuccessAt).toBe(3250)
  expect(JSON.stringify(diagnostics)).not.toMatch(/private-track|secret-private-token|Authorization/)
})

it('never retries ambiguous writes, conflicts, auth denials, missing items or invalid JSON', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const transport = new CloudHttpTransport(base, fetcher, { sleep: immediate })
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(transport.send('paint', { method: 'POST' }, json)).rejects.toMatchObject({ category: 'server', status: 503 })
  fetcher.mockRejectedValueOnce(new TypeError('lost acknowledgement'))
  await expect(transport.send('activity', { method: 'POST' }, json)).rejects.toMatchObject({ category: 'network' })
  for (const [status, category] of [[401, 'authentication'], [403, 'denied'], [409, 'conflict'], [404, 'not-found']] as const) {
    fetcher.mockResolvedValueOnce(new Response(null, { status }))
    await expect(transport.send('inventory', {}, json)).rejects.toMatchObject({ status, category })
  }
  fetcher.mockResolvedValueOnce(new Response('not json'))
  await expect(transport.send('inventory', {}, json)).rejects.toMatchObject({ category: 'invalid-payload' })
  expect(fetcher).toHaveBeenCalledTimes(7)
})

it('does not retry before a long server Retry-After, and reports when retry is allowed', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
  const transport = new CloudHttpTransport(base, fetcher, { now: () => 1000, sleep: immediate })
  await expect(transport.send('inventory', {}, json)).rejects.toMatchObject({ category: 'throttled', retryAt: 61_000 })
  expect(fetcher).toHaveBeenCalledOnce()
  expect(transport.diagnostics().recent.at(-1)?.nextRetryAt).toBe(61_000)
})

it('bounds both hung fetch and hung response decoding even when fetch ignores abort', async () => {
  vi.useFakeTimers()
  try {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    const transport = new CloudHttpTransport(base, fetcher, { timeoutMs: 100, maxAttempts: 1 })
    const hung = expect(transport.send('inventory', {}, json)).rejects.toMatchObject({ category: 'timeout' })
    await vi.advanceTimersByTimeAsync(100)
    await hung
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    const body = expect(transport.send('inventory', {}, () => new Promise(() => undefined))).rejects.toBeInstanceOf(CloudHttpError)
    await vi.advanceTimersByTimeAsync(100)
    await body
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  } finally { vi.useRealTimers() }
})

it('cancels queued retries on account change and ignores late responses', async () => {
  const controller = new AbortController()
  let entered = false
  const sleep = vi.fn(async () => { entered = true; return new Promise<void>(() => undefined) })
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
  const transport = new CloudHttpTransport(base, fetcher, { sleep })
  const pending = expect(transport.send('inventory', {}, json, [controller.signal])).rejects.toThrow('Account changed')
  await vi.waitFor(() => expect(entered).toBe(true))
  controller.abort(new Error('Account changed.'))
  await pending
  expect(fetcher).toHaveBeenCalledOnce()
  expect(transport.diagnostics().recent.at(-1)?.category).toBe('cancelled')
})

it('retries at most three read attempts and preserves the final failure', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
  const transport = new CloudHttpTransport(base, fetcher, { sleep: immediate })
  await expect(transport.send('inventory', {}, json)).rejects.toMatchObject({ category: 'server', status: 503 })
  expect(fetcher).toHaveBeenCalledTimes(3)
  expect(transport.diagnostics().recent.at(-1)?.attempts).toBe(3)
})

it('preserves the specialized denial cause without decoding or retrying the response', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: 'Denied' }, { status: 403 }))
  const transport = new CloudHttpTransport(base, fetcher, { sleep: immediate })
  const cause = new Error('Legacy import is not authorized')
  const readError = vi.fn(async (response: Response) => {
    expect(await response.json()).toEqual({ error: 'Denied' })
    return cause
  })
  const decode = vi.fn(json)
  await expect(transport.send('initialize', { method: 'POST' }, decode, [], readError))
    .rejects.toMatchObject({ category: 'denied', status: 403, cause })
  expect(readError).toHaveBeenCalledOnce()
  expect(decode).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledOnce()
})

it('retries a broken read stream after receiving headers but keeps the HTTP status in diagnostics', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const decode = vi.fn(json).mockRejectedValueOnce(new TypeError('Broken response stream'))
  const transport = new CloudHttpTransport(base, fetcher, { sleep: immediate })
  await expect(transport.send('inventory', {}, decode)).resolves.toEqual({ ok: true })
  expect(transport.diagnostics().recent.map(event => [event.status, event.category])).toEqual([
    [200, 'network'], [200, 'success'],
  ])
})

it('classifies personal sync requests without exporting private query values', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }))
  const transport = new CloudHttpTransport(base, fetcher)
  await transport.send('personal-sync?kind=track&cursor=private-cursor', {}, json)
  await transport.send('personal-sync?kind=score&id=private-id&key=private-key', {}, json)
  await transport.send('personal-sync?kind=ghost', { method: 'POST' }, json)
  await transport.send('personal-sync?kind=track&action=received-challenge&key=private-track', {}, json)
  const diagnostics = transport.diagnostics()
  expect(diagnostics.recent.map(event => [event.syncKind, event.syncOperation])).toEqual([
    ['track', 'list'], ['score', 'download'], ['ghost', 'upload'], ['track', 'received-replay'],
  ])
  expect(JSON.stringify(diagnostics)).not.toContain('private-')
})

it('exports only bounded allowlisted reward timing metrics and ignores missing headers', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ok: true }, { headers: {
      'Server-Timing': 'reward-auth;dur=12, reward-podium;dur=34, reward-entitlements;dur=56, reward-total;dur=102, secret;desc="private"',
    } }))
    .mockResolvedValueOnce(Response.json({ ok: true }, { headers: {
      'Server-Timing': 'reward-total;dur=99999999, reward-auth;dur=-1, reward-podium;dur=secret',
    } }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const transport = new CloudHttpTransport(base, fetcher)
  for (let i = 0; i < 3; i++) await transport.send('rewards/reconcile', { method: 'POST' }, json)
  const events = transport.diagnostics().recent
  expect(events[0]?.serverMs).toEqual({ 'reward-auth': 12, 'reward-podium': 34, 'reward-entitlements': 56, 'reward-total': 102 })
  expect(events[1]?.serverMs).toBeUndefined()
  expect(events[2]?.serverMs).toBeUndefined()
  expect(JSON.stringify(events)).not.toMatch(/secret|private/)
})

it('retains only recognized reward failure stages on failed reconciliation', async () => {
  const send = (stage: string) => Response.json({}, { status: 503, headers: { 'X-TrackForge-Reward-Stage': stage } })
  const transport = new CloudHttpTransport(base, vi.fn<typeof fetch>()
    .mockResolvedValueOnce(send('inventory')).mockResolvedValueOnce(send('private-data')), { maxAttempts: 1 })
  for (let i = 0; i < 2; i++) await expect(transport.send('rewards/reconcile', { method: 'POST' }, json)).rejects.toMatchObject({ status: 503 })
  const events = transport.diagnostics().recent
  expect(events[0]?.rewardFailureStage).toBe('inventory')
  expect(events[1]?.rewardFailureStage).toBeUndefined()
  expect(JSON.stringify(events)).not.toContain('private-data')
})

it('does not carry reward metadata from a failed attempt into the next response', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: {
      'X-TrackForge-Reward-Stage': 'inventory', 'Server-Timing': 'reward-total;dur=42',
    } }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const transport = new CloudHttpTransport(base, fetcher, { sleep: immediate })
  await expect(transport.send('rewards/reconcile', {}, json)).resolves.toEqual({ ok: true })
  const [failed, succeeded] = transport.diagnostics().recent
  expect(failed).toMatchObject({ status: 503, attempts: 1, rewardFailureStage: 'inventory', serverMs: { 'reward-total': 42 } })
  expect(succeeded).toMatchObject({ status: 200, attempts: 2, category: 'success' })
  expect(succeeded?.serverMs).toBeUndefined()
  expect(succeeded?.rewardFailureStage).toBeUndefined()
})

it('does not repopulate diagnostics after an account epoch reset', async () => {
  let complete: (response: Response) => void = () => { throw new Error('Fetch did not start') }
  const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(resolve => { complete = resolve }))
  const transport = new CloudHttpTransport(base, fetcher)
  const pending = transport.send('inventory', {}, json)
  expect(fetcher).toHaveBeenCalledOnce()
  transport.reset()
  complete(Response.json({ ok: true }))
  await expect(pending).resolves.toEqual({ ok: true })
  expect(transport.diagnostics()).toEqual({ recent: [], lastSuccessAt: null })
})
