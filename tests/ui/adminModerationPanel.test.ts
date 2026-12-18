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
