import { describe, expect, it, vi } from 'vitest'
import { GUEST_RETENTION_AGE_MS } from '../../../../src/domain/progression/guestRetention.js'
import { runGuestCleanupScanPage, type GuestCleanupCursorStore } from '../../src/account/guestCleanupCursor.js'
import type { GuestCleanupRepository } from '../../src/account/guestCleanup.js'

function setup() {
  let saved: Awaited<ReturnType<GuestCleanupCursorStore['read']>> = null
  let version = 0
  const store: GuestCleanupCursorStore = {
    read: async () => saved,
    create: async value => { if (saved) return false; saved = { ...value, _etag: `${++version}` }; return true },
    replace: async (value, etag) => { if (saved?._etag !== etag) return false; saved = { ...value, _etag: `${++version}` }; return true },
    remove: async etag => { if (saved?._etag !== etag) return false; saved = null; return true },
  }
  const repository: GuestCleanupRepository = { listCandidates: vi.fn(), claimAndEnqueue: vi.fn() }
  return { store, repository, saved: () => saved }
}

describe('durable guest cleanup cursor', () => {
  it('advances empty pages using the same cutoff, then completes the scan', async () => {
    const { store, repository, saved } = setup()
    vi.mocked(repository.listCandidates).mockResolvedValueOnce({ rows: [], continuation: 'page-2' })
      .mockResolvedValueOnce({ rows: [], continuation: 'page-3' }).mockResolvedValueOnce({ rows: [] })
    const start = GUEST_RETENTION_AGE_MS + 5000
    await runGuestCleanupScanPage(repository, store, start)
    await runGuestCleanupScanPage(repository, store, start + 5000)
    await runGuestCleanupScanPage(repository, store, start + 10000)
    expect(repository.listCandidates).toHaveBeenNthCalledWith(1, 5000, 50, undefined)
    expect(repository.listCandidates).toHaveBeenNthCalledWith(2, 5000, 50, 'page-2')
    expect(repository.listCandidates).toHaveBeenNthCalledWith(3, 5000, 50, 'page-3')
    expect(saved()).toBeNull()
  })

  it('advances after invalid and conflicted candidates', async () => {
    const { store, repository, saved } = setup()
    const now = GUEST_RETENTION_AGE_MS + 5000
    const candidate = { id: 'guest-identity', userId: `guest_${'a'.repeat(32)}`, kind: 'guest', state: 'active', lastActiveAt: 1000, _etag: 'etag' }
    vi.mocked(repository.listCandidates).mockResolvedValueOnce({ rows: [{ invalid: true }, candidate], continuation: 'next' })
    vi.mocked(repository.claimAndEnqueue).mockResolvedValueOnce(false)
    await runGuestCleanupScanPage(repository, store, now)
    expect(repository.claimAndEnqueue).toHaveBeenCalledOnce()
    expect(saved()?.continuation).toBe('next')
  })

  it('keeps its cursor after page failure', async () => {
    const { store, repository, saved } = setup()
    const now = GUEST_RETENTION_AGE_MS + 5000
    vi.mocked(repository.listCandidates).mockResolvedValueOnce({ rows: [], continuation: 'page-2' })
      .mockRejectedValueOnce(new Error('unavailable'))
    await runGuestCleanupScanPage(repository, store, now)
    await expect(runGuestCleanupScanPage(repository, store, now + 1)).rejects.toThrow('unavailable')
    expect(saved()?.continuation).toBe('page-2')
  })

  it('stops a scan that exceeds its page budget', async () => {
    const { store, repository } = setup()
    const now = GUEST_RETENTION_AGE_MS + 5000
    const stored = { id: 'scan' as const, userId: 'guest-cleanup-cursor-v1' as const,
      kind: 'guest-cleanup-cursor' as const, scanStartedAt: now, pages: 10_000, continuation: 'next', _etag: 'etag' }
    vi.spyOn(store, 'read').mockResolvedValueOnce(stored)
    await expect(runGuestCleanupScanPage(repository, store, now)).rejects.toThrow('requires investigation')
    expect(repository.listCandidates).not.toHaveBeenCalled()
  })

  it('does not overwrite a newer cursor after competing invocations', async () => {
    const { store, repository, saved } = setup()
    const now = GUEST_RETENTION_AGE_MS + 5000
    let release: (() => void) | undefined
    const pause = new Promise<void>(resolve => { release = resolve })
    vi.mocked(repository.listCandidates).mockImplementationOnce(async () => { await pause; return { rows: [], continuation: 'older' } })
      .mockResolvedValueOnce({ rows: [], continuation: 'newer' })
    const older = runGuestCleanupScanPage(repository, store, now)
    await vi.waitFor(() => expect(repository.listCandidates).toHaveBeenCalledTimes(1))
    await runGuestCleanupScanPage(repository, store, now + 1)
    release?.()
    await older
    expect(saved()?.continuation).toBe('newer')
  })
})
