import { GUEST_INACTIVITY_MS, GUEST_RETENTION_AGE_MS } from '../../../../src/domain/progression/guestRetention.js'
import { describe, expect, it, vi } from 'vitest'
import { GUEST_CLEANUP_BATCH_SIZE, isInactiveGuest, runGuestCleanupPage } from '../../src/account/guestCleanup.js'

const now = 100 * 24 * 60 * 60 * 1000
const cutoff = now - GUEST_RETENTION_AGE_MS
const guest = { id: 'guest-identity', userId: `guest_${'a'.repeat(32)}`, kind: 'guest', state: 'active', lastActiveAt: cutoff, _etag: 'v1' }

describe('inactive guest cleanup', () => {
  it('includes the conservative cutoff, excludes recent, registered, linking and malformed identities', () => {
    expect(isInactiveGuest(guest, cutoff)).toBe(true)
    for (const row of [
      { ...guest, lastActiveAt: cutoff + 1 },
      { ...guest, kind: 'registered' },
      { ...guest, state: 'linking' },
      { ...guest, state: 'purging' },
      { ...guest, kind: undefined },
      { ...guest, _etag: '' },
      { ...guest, userId: '123' },
      { ...guest, lastActiveAt: NaN },
    ]) expect(isInactiveGuest(row, cutoff)).toBe(false)
  })

  it('reports a bounded page without claiming in dry run', async () => {
    const repository = { listCandidates: vi.fn().mockResolvedValue({ rows: [guest, { ...guest, kind: 'registered' }], continuation: 'next' }), claimAndEnqueue: vi.fn() }
    expect(await runGuestCleanupPage(repository, { now, dryRun: true })).toEqual({ scanned: 2, eligible: 1, claimed: 0, conflicted: 0, continuation: 'next' })
    expect(repository.listCandidates).toHaveBeenCalledWith(cutoff, GUEST_CLEANUP_BATCH_SIZE, undefined)
    expect(repository.claimAndEnqueue).not.toHaveBeenCalled()
  })

  it('uses the observed ETag in an immutable atomic claim and reports a concurrent change', async () => {
    const claimAndEnqueue = vi.fn().mockResolvedValue(false)
    const repository = { listCandidates: vi.fn().mockResolvedValue({ rows: [guest] }), claimAndEnqueue }
    expect(await runGuestCleanupPage(repository, { now, dryRun: false, continuation: 'prior' })).toEqual({ scanned: 1, eligible: 1, claimed: 0, conflicted: 1 })
    const candidate = claimAndEnqueue.mock.calls[0]?.[0]
    expect(candidate).toEqual(guest)
    expect(Object.isFrozen(candidate)).toBe(true)
    expect(claimAndEnqueue).toHaveBeenCalledWith(guest, cutoff)
    expect(repository.listCandidates).toHaveBeenCalledWith(cutoff, GUEST_CLEANUP_BATCH_SIZE, 'prior')
  })

  it('counts a successful durable claim and propagates repository failures', async () => {
    const repository = { listCandidates: vi.fn().mockResolvedValue({ rows: [guest] }), claimAndEnqueue: vi.fn().mockResolvedValue(true) }
    expect(await runGuestCleanupPage(repository, { now, dryRun: false })).toMatchObject({ eligible: 1, claimed: 1, conflicted: 0 })
    repository.claimAndEnqueue.mockRejectedValue(new Error('storage unavailable'))
    await expect(runGuestCleanupPage(repository, { now, dryRun: false })).rejects.toThrow('storage unavailable')
  })

  it('rejects oversized pages and invalid clocks before any claim', async () => {
    const repository = { listCandidates: vi.fn().mockResolvedValue({ rows: Array(GUEST_CLEANUP_BATCH_SIZE + 1).fill(guest) }), claimAndEnqueue: vi.fn() }
    await expect(runGuestCleanupPage(repository, { now, dryRun: false })).rejects.toThrow('Invalid guest cleanup page')
    await expect(runGuestCleanupPage(repository, { now: NaN, dryRun: false })).rejects.toThrow('Invalid guest cleanup options')
    expect(repository.claimAndEnqueue).not.toHaveBeenCalled()
  })
})

it('never admits a guest with an unpersisted recent activity inside the write interval', async () => {
  const repository = { listCandidates: vi.fn().mockResolvedValue({ rows: [{ ...guest, lastActiveAt: now - GUEST_INACTIVITY_MS }] }), claimAndEnqueue: vi.fn() }
  expect(await runGuestCleanupPage(repository, { now, dryRun: false })).toMatchObject({ eligible: 0, claimed: 0 })
  expect(repository.claimAndEnqueue).not.toHaveBeenCalled()
})
