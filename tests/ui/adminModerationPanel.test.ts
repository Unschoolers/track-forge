// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createModerationPanel, type ModerationCase } from '@/ui/admin/moderationPanel'

const item: ModerationCase = {
  id: 'case', title: 'Circuit', scope: 'track', priority: 'urgent',
  reporters24h: 2, reporters7d: 3, reporters: 4, oldest: 1,
  reasons: [], requested: [], creatorKey: 'creator', canSuspend: true,
  evidenceCount: 1, lookup: { scope: 'content', trackId: 'track', revision: 'rev' },
}
it('keeps decisions separate from evidence inspection and retains manual actions', () => {
  const inspect = vi.fn()
  const decide = vi.fn()
  const panel = createModerationPanel({ items: [item], total: 1, needsReview: 1 }, false, { inspect, decide })
  const decisions = panel.querySelector<HTMLDetailsElement>('.admin-moderation-decisions')
  expect(decisions?.open).toBe(false)
  expect(panel.querySelector('[data-priority="urgent"]')?.textContent).toBe('Urgent')
  panel.querySelector<HTMLButtonElement>('[data-action="admin-inspect"]')?.click()
  expect(inspect).toHaveBeenCalledWith(item, 0, expect.any(HTMLElement))
  expect(decide).not.toHaveBeenCalled()
  if (!decisions) throw new Error('Missing decisions disclosure')
  decisions.open = true
  decisions.querySelector<HTMLButtonElement>('[data-action="admin-track-hidden"]')?.click()
  expect(decide).toHaveBeenCalledWith(item, 'track-hidden')
})

it('uses server pagination and requires named inline confirmation before reversing a suspension', async () => {
  const page = vi.fn()
  const creatorKey = 'a'.repeat(64)
  const suspensions = vi.fn()
    .mockResolvedValueOnce({ items: [{ creatorKey, suspendedAt: 1770000000000, revision: '"revision"' }] })
    .mockResolvedValueOnce(undefined).mockResolvedValueOnce({ items: [] })
  const panel = createModerationPanel({ items: [item], total: 100, needsReview: 51, page: 2, pageCount: 2 }, false,
    { inspect: vi.fn(), decide: vi.fn(), page, suspensions, current: () => true })
  panel.querySelector<HTMLButtonElement>('[data-action="admin-moderation-prev"]')?.click()
  expect(page).toHaveBeenCalledExactlyOnceWith(1)
  const disclosure = Array.from(panel.querySelectorAll('details')).find(node => node.firstElementChild?.textContent === 'Suspended creators')
  if (!disclosure) throw new Error('Missing suspended creators disclosure')
  disclosure.open = true
  disclosure.dispatchEvent(new Event('toggle'))
  await vi.waitFor(() => expect(disclosure.textContent).toContain('Creator aaaaaaaaaaaa'))
  disclosure.querySelector<HTMLButtonElement>('[data-action="admin-suspension-start"]')?.click()
  expect(suspensions).toHaveBeenCalledExactlyOnceWith({ action: 'list-suspensions' })
  expect(disclosure.textContent).toContain('Reverse the suspension for Creator aaaaaaaaaaaa?')
  disclosure.querySelector<HTMLButtonElement>('[data-action="admin-suspension-confirm"]')?.click()
  await vi.waitFor(() => expect(disclosure.textContent).toContain('Suspension reversed for Creator aaaaaaaaaaaa.'))
  expect(suspensions).toHaveBeenNthCalledWith(2, { action: 'unsuspend-creator', creatorKey, revision: '"revision"' })
  expect(suspensions).toHaveBeenNthCalledWith(3, { action: 'list-suspensions' })
})
