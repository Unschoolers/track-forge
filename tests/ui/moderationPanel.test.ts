// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createModerationPanel, type ModerationCase } from '@/ui/admin/moderationPanel'
const example: ModerationCase = { id: 'case', title: 'Reported track', scope: 'track', priority: 'monitor',
  reporters24h: 9, reporters7d: 9, reporters: 9, oldest: 0, reasons: ['spam'], requested: [],
  creatorKey: 'creator', canSuspend: true, evidenceCount: 1,
  lookup: { scope: 'content', trackId: 'track', revision: 'revision' } }
it('keeps low-volume cases out of the default view and exposes grouped review when requested', () => {
  const actions = { inspect: vi.fn(), decide: vi.fn() }
  const queue = { items: [example], total: 1, needsReview: 0 }
  expect(createModerationPanel(queue, false, actions).textContent).toContain('Nothing needs your attention')
  const panel = createModerationPanel(queue, true, actions)
  panel.querySelector<HTMLElement>('.admin-moderation-summary')?.click()
  panel.querySelector<HTMLElement>('.admin-moderation-decisions > summary')?.click()
  const dismiss = panel.querySelector<HTMLButtonElement>('[data-action="admin-dismissed"]')
  if (!dismiss) throw new Error('Missing dismissal action')
  dismiss.click()
  expect(actions.decide).toHaveBeenCalledWith(example, 'dismissed')
})
it('exposes only safe decisions for legacy Cup rows and locks a retry to its original decision', () => {
  const item: ModerationCase = { ...example, scope: 'cup-entry', priority: 'review', canSuspend: false, requested: ['cup-entry-hidden'] }
  const panel = createModerationPanel({ items: [item], total: 1, needsReview: 1 }, false, { inspect: vi.fn(), decide: vi.fn() })
  expect(panel.querySelector('[data-action="admin-creator-suspended"]')).toBeNull()
  expect(panel.querySelector('[data-action="admin-track-hidden"]')).toBeNull()
  expect(panel.querySelector<HTMLButtonElement>('[data-action="admin-dismissed"]')?.disabled).toBe(true)
  expect(panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-entry-hidden"]')?.disabled).toBe(false)
  expect(panel.querySelector<HTMLDetailsElement>('.admin-moderation-decisions')?.open).toBe(true)
})

it('opens only the first attention case and pending retries by default', () => {
  const items: ModerationCase[] = [
    example,
    { ...example, id: 'urgent', priority: 'urgent', title: 'Urgent track' },
    { ...example, id: 'review', priority: 'review', title: 'Review track' },
    { ...example, id: 'retry', priority: 'review', requested: ['dismissed'] },
  ]
  const panel = createModerationPanel({ items, total: items.length, needsReview: 3 }, true, { inspect: vi.fn(), decide: vi.fn() })
  const rows = Array.from(panel.querySelectorAll<HTMLDetailsElement>('.admin-moderation-disclosure'))
  expect(rows.map(row => row.open)).toEqual([false, true, false, true])
  const review = rows[2]
  const summary = review?.querySelector<HTMLElement>('.admin-moderation-summary')
  expect(summary?.textContent).toContain('Review track')
  expect(summary?.textContent).toContain('Marketplace track')
  expect(summary?.textContent).toContain('Spam or impersonation')
  expect(summary?.textContent).toContain('9 reporters in 24h')
  summary?.click()
  expect(review?.open).toBe(true)
  expect(review?.querySelector('.admin-moderation-metrics')).not.toBeNull()
  expect(review?.querySelector<HTMLDetailsElement>('.admin-moderation-decisions')?.open).toBe(false)
})

it('puts report evidence ahead of the safe action disclosure and forwards its target', () => {
  const inspect = vi.fn()
  const panel = createModerationPanel({ items: [{ ...example, priority: 'urgent', evidenceCount: 2 }], total: 1, needsReview: 1 }, false, { inspect, decide: vi.fn() })
  const card = panel.querySelector<HTMLElement>('.admin-moderation-case')
  const inspectButton = panel.querySelector<HTMLButtonElement>('[data-action="admin-inspect"]')
  const evidence = panel.querySelector<HTMLElement>('.admin-moderation-evidence')
  expect(card?.querySelector('.admin-moderation-heading [data-priority="urgent"]')).not.toBeNull()
  expect(card?.querySelector('.admin-moderation-reasons')?.textContent).toContain('Spam')
  expect(panel.textContent).toContain('2 evidence items')
  expect(inspectButton).not.toBeNull()
  if (!inspectButton || !evidence) throw new Error('Missing evidence review controls')
  inspectButton.click()
  expect(inspect).toHaveBeenCalledWith(expect.objectContaining({ id: 'case' }), 0, evidence)
})
