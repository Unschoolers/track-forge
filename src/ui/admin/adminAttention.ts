import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { adminIcon } from './adminIcons'
import { button, createUiSurface, element } from '@/ui/dom'
import './adminAttention.css'

interface Signals {
  overdue?: number | null | undefined
  reports?: number
  urgent?: boolean
}

interface AttentionItem {
  id: string
  week?: number
  title: string
  detail: string
}

function incidentItem(value: unknown): AttentionItem | undefined {
  if (!value || typeof value !== 'object' || !('status' in value)) return
  if (value.status === 'unavailable') return { id: 'health', title: 'Monitoring unavailable', detail: 'Retry the 24-hour incident check.' }
  if (value.status !== 'available') return
  return incidentCounts(value)
}

function incidentCounts(value: object) {
  if (!('groups' in value) || !('windowLabel' in value) || typeof value.windowLabel !== 'string') return
  if (!['24 hours', '7 days', '30 days'].includes(value.windowLabel)) return
  const groups = 'uncheckedDegradedGroups' in value ? value.uncheckedDegradedGroups : value.groups
  if (typeof groups !== 'number' || !Number.isSafeInteger(groups) || groups <= 0) return
  return incidentNotice(groups, rewardFailures(value), value.windowLabel)
}

function rewardFailures(value: object) {
  if ('uncheckedRewardReconciliationGroups' in value) return value.uncheckedRewardReconciliationGroups
  return 'rewardReconciliationGroups' in value ? value.rewardReconciliationGroups : 0
}

function incidentNotice(groups: number, rewards: unknown, windowLabel: string): AttentionItem {
  if (typeof rewards === 'number' && rewards > 0) {
    return { id: 'health', title: 'Review reward request failures', detail: `Observed in ${windowLabel}. Reward delivery is unconfirmed.` }
  }
  return { id: 'health', title: 'Review observed failures', detail: `${groups} incident group${groups === 1 ? '' : 's'} shown · ${windowLabel}` }
}

function cupItems(calendar: AdminCupCalendar | undefined): AttentionItem[] {
  if (!calendar) return []
  const items: AttentionItem[] = []
  const next = calendar.slots[1]
  for (const slot of [calendar.previousSlot, calendar.slots[0]]) {
    if (!slot?.verification) continue
    const { pending, closure } = slot.verification
    if (!pending && closure !== 'finalizing') continue
    const snapshot = slot.configuration.snapshot
    const detail = pending ? `${pending} accepted proof${pending === 1 ? '' : 's'} awaiting resolution` : 'Standings are still being finalized'
    items.push({ id: 'cups', week: snapshot.week, title: pending ? 'Cup verification pending' : 'Cup finalization pending',
      detail: `${cupDisplayTitle(slot.configuration)} · ${detail}` })
  }
  if (next?.admission === 'unpublished') {
    items.push({ id: 'cups', week: next.configuration.snapshot.week, title: 'Next Cup is unpublished', detail: 'Check the schedule before publishing.' })
  }
  return items
}

function supportItems({ overdue, reports, urgent }: Signals) {
  const items: AttentionItem[] = []
  if (overdue === null) items.push({ id: 'payments', title: 'Payment check unavailable', detail: 'Check order delivery in Payments.' })
  if (overdue && overdue > 0) items.push({ id: 'payments', title: `${overdue} overdue purchase${overdue === 1 ? '' : 's'}`, detail: 'Check delivery in Payments.' })
  if (reports) items.push({ id: 'moderation', title: `${reports} report${reports === 1 ? '' : 's'} to review`,
    detail: urgent ? 'Urgent · Review in moderation' : 'Review evidence in moderation' })
  return items
}

function attentionItems(calendar: AdminCupCalendar | undefined, incidents: unknown, signals: Signals): AttentionItem[] {
  const incident = incidentItem(incidents)
  return [...(incident ? [incident] : []), ...supportItems(signals), ...cupItems(calendar)]
}

export function adminAttention(calendar: AdminCupCalendar | undefined, incidents: unknown, open: (id: string, week?: number) => void, signals: Signals = {}): HTMLElement {
  const items = attentionItems(calendar, incidents, signals)
  const panel = createUiSurface('section', 'admin-attention', 'dense')
  panel.setAttribute('aria-label', 'Needs attention')
  panel.hidden = items.length === 0
  if (!items.length) return panel
  const list = createUiSurface('div', 'admin-alert-list')
  panel.append(element('h2', '', 'Needs attention'), list)
  for (const item of items) {
    const control = button(item.title, `admin-attention-${item.id}`, () => item.week === undefined ? open(item.id) : open(item.id, item.week), 'tf-menu-action admin-attention-action')
    control.replaceChildren(adminIcon(item.id), element('strong', '', item.title), element('small', '', item.detail), adminIcon('next'))
    list.append(control)
  }
  return panel
}

export function paintBadges(nav: HTMLElement, reports: number, calendar: AdminCupCalendar | undefined, incidents: unknown, overdue?: number | null): void {
  const ids = new Set(attentionItems(calendar, incidents, { overdue }).map(item => item.id === 'payments' ? 'analytics' : item.id))
  if (Number.isSafeInteger(reports) && reports > 0) ids.add('moderation')
  for (const control of nav.querySelectorAll<HTMLElement>('[data-destination-id], .admin-nav-more')) {
    control.querySelector('.admin-attention-badge')?.remove()
    const id = control.dataset.destinationId
    const active = id ? ids.has(id) : [...ids].some(key => key !== 'overview' && key !== 'players' && key !== 'moderation')
    if (!active) continue
    const badge = element('span', 'admin-attention-badge', '!')
    badge.setAttribute('aria-label', 'Needs attention')
    control.append(badge)
  }
}
