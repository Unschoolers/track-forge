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
