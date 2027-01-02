// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindStudioOwner, clearStudioDevice, signoutKey, studioRecovery } from '@/ui/admin/studioRecovery'
import { adminDialogs } from '@/ui/admin/adminDialog'

const owner = 'a'.repeat(64)
beforeEach(() => { localStorage.clear(); bindStudioOwner(owner) })
afterEach(() => { vi.restoreAllMocks(); bindStudioOwner(); localStorage.clear() })

it('blocks cross-owner reads, older tabs and session-expired writes', () => {
  const old = studioRecovery('cup')
  const draft = { rounds: [], title: 'North' }
  old.save(draft)
  bindStudioOwner()
  old.save({ title: 'Lost' })
  bindStudioOwner('f'.repeat(64))
  const other = studioRecovery('cup')
  other.offer(vi.fn())
  expect(other.notice.hidden).toBe(true)
  bindStudioOwner(owner)
  const current = studioRecovery('cup')
  const restore = vi.fn().mockReturnValue(true)
  current.offer(restore)
  current.save({ title: 'Overwritten' })
  current.notice.querySelector<HTMLButtonElement>('[data-action="admin-restore-copy"]')?.click()
  expect(restore).toHaveBeenCalledWith(draft)
  localStorage.setItem('unrelated', 'keep')
  clearStudioDevice()
  expect(localStorage.getItem('unrelated')).toBe('keep')
  expect(Object.values(localStorage)).not.toContain(JSON.stringify(draft))
  expect(Object.keys(localStorage).some(key => key.startsWith('wheeligans:studio:'))).toBe(false)
})

it('clears saved copies even if storage refuses the sign-out marker', () => {
  studioRecovery('cup').save({ title: 'North' })
  expect(localStorage.length).toBe(1)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
  expect(clearStudioDevice()).toBe(false)
  expect(localStorage.length).toBe(0)
})

it('will not recreate a copy from a second tab signed out elsewhere', () => {
  const current = studioRecovery('cup')
  localStorage.setItem(signoutKey, 'changed')
  current.save({ title: 'Late edit' })
  expect(localStorage.length).toBe(1)
})

it('offers discard for a failed restoration without accepting changes', async () => {
  const saved = studioRecovery('season')
  saved.save({ revision: 7 })
  const next = studioRecovery('season')
  next.offer(async () => false)
  next.notice.querySelector<HTMLButtonElement>('[data-action="admin-restore-copy"]')?.click()
  await vi.waitFor(() => expect(next.notice.textContent).toContain('no longer matches'))
  expect(next.active()).toBe(false)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  next.notice.querySelector<HTMLButtonElement>('[data-action="admin-discard-copy"]')?.click()
  await vi.waitFor(() => expect(next.notice.hidden).toBe(true))
  expect(localStorage.length).toBe(0)
})
