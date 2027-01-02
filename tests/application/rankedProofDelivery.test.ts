import { deferred } from '../fixtures/deferred'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PendingRankedProof, RankedProofStore } from '@/application/ports/rankedProofStore'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { RankedProofDelivery, type DeliveryStatus } from '@/application/progression/rankedProofDelivery'
import { RankedProofFailure } from '@/application/progression/rankedProofFailure'
import type { RankedRaceTicket } from '@/application/progression/rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'

const ticket: RankedRaceTicket = {
  owner: '111', accountEpoch: 1,
  session: { sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', trackId: 'a'.repeat(64), revision: 'b'.repeat(64),
    physicsVersion: 'c'.repeat(64), issuedAt: 1, expiresAt: 900001, setup: { seed: 2, car: 'blue', laps: 1 } },
}
const controls: readonly ReplayControl[] = [[120, 0, 1, 0, 0]]
const receipt = { timeMicros: 2_000_000, leaderboardId: 'a'.repeat(64) }

function busy(after = 1000) {
  return new CloudHttpError('throttled', 429, Date.now() + after, { cause: new RankedProofFailure('verification-busy') })
}

function fixture() {
  const rows = new Map<string, PendingRankedProof>()
  const store = {
    save: vi.fn(async (proof: PendingRankedProof) => { rows.set(proof.session.sessionId, structuredClone(proof)) }),
    list: vi.fn(async (owner: string) => [...rows.values()].filter(row => row.owner === owner)),
    remove: vi.fn(async (proof: PendingRankedProof) => { rows.delete(proof.session.sessionId) }),
  } satisfies RankedProofStore
  let owner = '111', epoch = 1, online = true
  const submit = vi.fn(async (_ticket: RankedRaceTicket, _controls: readonly ReplayControl[], _signal?: AbortSignal) => receipt)
  const owned = vi.fn(submit)
  const notify = vi.fn<(_: RankedRaceTicket, status: DeliveryStatus) => void>()
  const open = () => new RankedProofDelivery({ snapshot: () => ({ userId: owner, progress: null }), accountEpoch: () => epoch,
    submitRankedRace: submit, submitOwnedGhostRace: owned }, notify, { store, online: () => online })
  return { rows, store, submit, owned, notify, open, connection: (connected: boolean) => { online = connected },
    login: (user: string) => { owner = user; epoch++ } }
}

beforeEach(() => { vi.useFakeTimers({ now: 5000 }) })
afterEach(() => { vi.useRealTimers() })

it('persists before the first send, coalesces duplicate submits and respects Retry-After across lifecycle events', async () => {
  const f = fixture()
  const q = f.open()
  f.submit.mockRejectedValueOnce(busy(30_000))
  await Promise.all([q.submit(ticket, controls), q.submit(ticket, controls)])
  expect(f.store.save).toHaveBeenCalledBefore(f.submit)
  expect(f.submit).toHaveBeenCalledTimes(1)
  expect(f.notify).toHaveBeenLastCalledWith(ticket, { kind: 'queued' })
  q.resume()
  await vi.advanceTimersByTimeAsync(29_999)
  expect(f.submit).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(9000)
  expect(f.submit).toHaveBeenCalledTimes(2)
  expect(f.submit.mock.calls[0]?.slice(0, 2)).toEqual(f.submit.mock.calls[1]?.slice(0, 2))
  expect(f.rows.size).toBe(0)
  expect(f.notify).toHaveBeenLastCalledWith(ticket, { kind: 'verified', receipt })
})

it('resumes the original owned ticket after restart only for its owner, with fresh credentials', async () => {
  const f = fixture()
  const first = f.open()
  f.connection(false)
  await first.submit({ ...ticket, scope: 'owned' }, controls)
  expect(f.owned).not.toHaveBeenCalled()
  expect(f.rows.get(ticket.session.sessionId)).not.toHaveProperty('accountEpoch')
  first.destroy()
  f.connection(true)
  const second = f.open()
  f.login('222')
  second.resume()
  await vi.runAllTimersAsync()
  expect(f.submit).not.toHaveBeenCalled()
  expect(f.rows.size).toBe(1)
  f.login('111')
  second.resume()
  second.resume()
  await vi.runAllTimersAsync()
  expect(f.owned).toHaveBeenCalledExactlyOnceWith({ ...ticket, accountEpoch: 3, scope: 'owned' }, controls, expect.any(AbortSignal))
  expect(f.rows.size).toBe(0)
})

it('keeps an unanswered request after teardown, then recovers its receipt using the same proof', async () => {
  const f = fixture()
  const q = f.open()
  f.submit.mockImplementationOnce(async (_ticket, _input, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new CloudHttpError('cancelled')))
  }))
  const sent = q.submit(ticket, controls)
  await vi.advanceTimersByTimeAsync(0)
  q.destroy()
  await sent
  expect(f.rows.size).toBe(1)
  f.open().resume()
  await vi.runAllTimersAsync()
  expect(f.submit.mock.calls[0]?.slice(0, 2)).toEqual(f.submit.mock.calls[1]?.slice(0, 2))
  expect(f.rows.size).toBe(0)
  expect(f.store.remove).toHaveBeenCalledOnce()
})

it('keeps multiple failed submissions intact after bounded retries and releases them after recovery', async () => {
  const f = fixture()
  const q = f.open()
  const another = { ...ticket, session: { ...ticket.session, sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e56' } }
  f.submit.mockRejectedValue(busy())
  await q.submit(ticket, controls)
  await q.submit(another, controls)
  await vi.runAllTimersAsync()
  expect(f.submit).toHaveBeenCalledTimes(14)
  expect(f.rows.size).toBe(2)
  f.submit.mockResolvedValue(receipt)
  q.resume()
  await vi.runAllTimersAsync()
  expect(f.rows.size).toBe(0)
  expect(f.store.remove).toHaveBeenCalledTimes(2)
})

it('does not clear other pending sessions or retry a definitive rejection', async () => {
  const f = fixture()
  const q = f.open()
  f.submit.mockRejectedValueOnce(new CloudHttpError('conflict', 409, null, { cause: new RankedProofFailure('session-expired') }))
  await q.submit(ticket, controls)
  await vi.runAllTimersAsync()
  expect(f.submit).toHaveBeenCalledTimes(1)
  expect(f.rows.size).toBe(0)
  expect(f.notify).toHaveBeenLastCalledWith(ticket, expect.objectContaining({ kind: 'failed', retryable: false }))
})

it('does not send a replay if the device could not persist it', async () => {
  const f = fixture()
  f.store.save.mockRejectedValueOnce(new Error('storage quota'))
  const q = f.open()
  await q.submit(ticket, controls)
  expect(f.submit).not.toHaveBeenCalled()
  expect(f.notify).toHaveBeenLastCalledWith(ticket, expect.objectContaining({ kind: 'failed', retryable: true }))
  await q.submit(ticket, controls)
  expect(f.submit).toHaveBeenCalledOnce()
})

it('never sends another account’s proof on a retry timer', async () => {
  const f = fixture()
  f.submit.mockRejectedValueOnce(busy())
  const q = f.open()
  await q.submit(ticket, controls)
  f.login('222')
  await vi.runAllTimersAsync()
  expect(f.submit).toHaveBeenCalledOnce()
  expect(f.rows.size).toBe(1)
})

it('does not redeliver a completed proof from a stale storage scan', async () => {
  const f = fixture()
  const q = f.open()
  f.submit.mockRejectedValueOnce(busy())
  await q.submit(ticket, controls)
  const snapshot = [...f.rows.values()]
  const scan = deferred<PendingRankedProof[]>()
  f.store.list.mockReturnValueOnce(scan.promise)
  q.resume()
  await vi.runAllTimersAsync()
  expect(f.rows.size).toBe(0)
  scan.resolve(snapshot)
  await vi.runAllTimersAsync()
  expect(f.submit).toHaveBeenCalledTimes(2)
  expect(f.store.remove).toHaveBeenCalledOnce()
})

it('recovers an ambiguous response and uses the original proof even if local cleanup also fails', async () => {
  const f = fixture()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const q = f.open()
  try {
    f.submit.mockRejectedValueOnce(new CloudHttpError('timeout'))
    f.store.remove.mockRejectedValueOnce(new Error('interrupted'))
    await q.submit(ticket, controls)
    await vi.runAllTimersAsync()
    expect(f.rows.size).toBe(1)
    expect(f.notify).toHaveBeenLastCalledWith(ticket, { kind: 'verified', receipt })
    q.destroy()
    f.open().resume()
    await vi.runAllTimersAsync()
    expect(f.submit).toHaveBeenCalledTimes(3)
    for (const [sent, input] of f.submit.mock.calls) expect([sent, input]).toEqual([ticket, controls])
    expect(f.rows.size).toBe(0)
  } finally { warning.mockRestore() }
})
