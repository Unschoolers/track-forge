// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { adminAttention, paintBadges } from '@/ui/admin/adminAttention'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'

function calendar(): AdminCupCalendar {
  const configuration = { schemaVersion: 1 as const, source: 'bundled' as const,
    revision: 'a'.repeat(64), snapshot: weeklyCup(WEEKLY_CUP_START) }
  return { currentWeek: WEEKLY_CUP_START, slots: [
    { configuration, admission: 'locked', verification: { pending: 2, closure: 'finalizing' } },
    { configuration: { ...configuration, snapshot: weeklyCup(WEEKLY_CUP_START + 7) }, admission: 'unpublished' },
  ] }
}

it('links confirmed incident groups and pending Cup work to their tools', () => {
  const open = vi.fn()
  const panel = adminAttention(calendar(), { status: 'available', groups: 3, windowLabel: '24 hours' }, open)
  expect(panel.hidden).toBe(false)
  expect(panel.querySelectorAll('button')).toHaveLength(3)
  panel.querySelectorAll('button').forEach(button => { button.click() })
  expect(open.mock.calls).toEqual([['health'], ['cups', WEEKLY_CUP_START], ['cups', WEEKLY_CUP_START + 7]])
})

it('shows a monitoring outage, hides empty signals and refreshes badges without duplication', () => {
  expect(adminAttention(undefined, { status: 'unavailable' }, vi.fn()).hidden).toBe(false)
  const nav = document.createElement('nav')
  nav.innerHTML = '<button data-destination-id="moderation"></button><button data-destination-id="cups"></button><button class="admin-nav-more"></button>'
  paintBadges(nav, 2, calendar(), undefined)
  paintBadges(nav, 2, calendar(), undefined)
  expect(nav.querySelectorAll('.admin-attention-badge')).toHaveLength(3)
  paintBadges(nav, 0, undefined, undefined)
  expect(nav.querySelectorAll('.admin-attention-badge')).toHaveLength(0)
})

it('counts only degraded observations and identifies reward reconciliation without claiming delivery', async () => {
  const { decodeHomeIncidents } = await import('@/ui/admin/operations/incidentFeed')
  const group = { operation: 'Reward reconciliation', code: 503, observed: 1, estimated: 1,
    firstSeen: '2026-12-17T00:00:00Z', lastSeen: '2026-12-17T01:00:00Z', severity: 'attention' }
  const result = decodeHomeIncidents({ schemaVersion: 1, window: '24h', status: 'available',
    from: '2026-12-16T00:00:00Z', to: '2026-12-17T00:00:00Z', evidence: {
      groups: [{ ...group, classification: 'degraded' }, { ...group, classification: 'informational' }], truncated: true,
    } })
  expect(result).toMatchObject({ status: 'available', groups: 1, rewardReconciliationGroups: 1, truncated: true })
  expect(adminAttention(undefined, result, vi.fn()).textContent).toContain('Reward delivery is unconfirmed')
  expect(decodeHomeIncidents({ schemaVersion: 1, window: '24h', status: 'unavailable' })).toEqual({ status: 'unavailable' })
})

it('clears checked incident badges while preserving moderation and Cup attention', () => {
  const nav = document.createElement('nav')
  nav.innerHTML = '<button data-destination-id="health"></button><button data-destination-id="moderation"></button><button data-destination-id="cups"></button><button class="admin-nav-more"></button>'
  const incidents = { status: 'available', groups: 2, rewardReconciliationGroups: 1, windowLabel: '24 hours',
    uncheckedDegradedGroups: 0, uncheckedRewardReconciliationGroups: 0 }
  expect(adminAttention(undefined, incidents, vi.fn()).hidden).toBe(true)
  paintBadges(nav, 2, calendar(), incidents)
  expect(nav.querySelector('[data-destination-id="health"] .admin-attention-badge')).toBeNull()
  expect(nav.querySelector('[data-destination-id="moderation"] .admin-attention-badge')).not.toBeNull()
  expect(nav.querySelector('[data-destination-id="cups"] .admin-attention-badge')).not.toBeNull()
  expect(nav.querySelector('.admin-nav-more .admin-attention-badge')).not.toBeNull()
  paintBadges(nav, 0, undefined, incidents)
  expect(nav.querySelectorAll('.admin-attention-badge')).toHaveLength(0)
})

it('keeps unchecked failures visible without attributing checked reward failures', () => {
  const incidents = { status: 'available', groups: 3, rewardReconciliationGroups: 1, windowLabel: '24 hours',
    uncheckedDegradedGroups: 2, uncheckedRewardReconciliationGroups: 0 }
  const panel = adminAttention(undefined, incidents, vi.fn())
  expect(panel.textContent).toContain('2 incident groups')
  expect(panel.textContent).not.toContain('Review reward request failures')
})

it('uses the full unchecked summary when the current page has no degraded groups', () => {
  const incidents = { status: 'available', groups: 0, rewardReconciliationGroups: 0, windowLabel: '24 hours',
    uncheckedDegradedGroups: 1, uncheckedRewardReconciliationGroups: 1 }
  const panel = adminAttention(undefined, incidents, vi.fn())
  expect(panel.hidden).toBe(false)
  expect(panel.textContent).toContain('Review reward request failures')
})

it('surfaces prior-week proofs, unconfirmed payments and urgent reports before shortcuts', () => {
  const week = WEEKLY_CUP_START
  const open = vi.fn()
  const sample = calendar()
  const previousSlot = { admission: 'closed' as const, verification: { pending: 3, closure: 'finalizing' as const },
    configuration: { schemaVersion: 1 as const, source: 'published' as const, revision: 'b'.repeat(64), snapshot: weeklyCup(week) } }
  const panel = adminAttention({ ...sample, currentWeek: week + 7, slots: sample.slots.slice(1), previousSlot }, undefined, open, { reports: 1, urgent: true, overdue: 2 })
  expect(panel.textContent).toContain('2 overdue purchases')
  const reports = panel.querySelector<HTMLButtonElement>('[data-action="admin-attention-moderation"]')
  expect(reports?.textContent).toContain('Urgent · Review in moderation')
  reports?.click()
  expect(open).toHaveBeenCalledWith('moderation')
  expect(panel.textContent).toContain('3 accepted proofs')
  panel.querySelector<HTMLButtonElement>('[data-action="admin-attention-cups"]')?.click()
  expect(open).toHaveBeenCalledWith('cups', week)
})
