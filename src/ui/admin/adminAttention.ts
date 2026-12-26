import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { adminIcon } from './adminIcons'
import { button, createUiSurface, element } from '@/ui/dom'
import './adminAttention.css'

interface AttentionItem {
  id: string
  week?: number
  title: string
  detail: string
}

function incidentItem(value: unknown): AttentionItem | undefined {
  if (!value || typeof value !== 'object' || !('status' in value) || value.status !== 'available' ||
      !('groups' in value) || !('windowLabel' in value) || typeof value.windowLabel !== 'string') return
  if (!['24 hours', '7 days', '30 days'].includes(value.windowLabel)) return
  const groups = 'uncheckedDegradedGroups' in value ? value.uncheckedDegradedGroups : value.groups
  if (typeof groups !== 'number' || !Number.isSafeInteger(groups) || groups <= 0) return
  const rewards = 'uncheckedRewardReconciliationGroups' in value
    ? value.uncheckedRewardReconciliationGroups
    : 'rewardReconciliationGroups' in value ? value.rewardReconciliationGroups : 0
  if (typeof rewards === 'number' && rewards > 0) {
    return { id: 'health', title: 'Review reward request failures', detail: `Observed in ${value.windowLabel}. Reward delivery is unconfirmed.` }
  }
  return { id: 'health', title: 'Review observed failures', detail: `${groups} incident group${groups === 1 ? '' : 's'} shown · ${value.windowLabel}` }
}

function cupItems(calendar: AdminCupCalendar | undefined): AttentionItem[] {
  if (!calendar) return []
  const items: AttentionItem[] = []
  const current = calendar.slots[0]
  const next = calendar.slots[1]
  if (current?.verification && current.verification.pending > 0) {
    items.push({ id: 'cups', week: current.configuration.snapshot.week, title: 'Cup verification pending', detail: `${current.verification.pending} accepted proof${current.verification.pending === 1 ? '' : 's'} awaiting resolution` })
  }
  if (next?.admission === 'unpublished') {
    items.push({ id: 'cups', week: next.configuration.snapshot.week, title: 'Next Cup is unpublished', detail: 'Review the forecast and publication requirements in Schedule.' })
  }
  return items
}

function attentionItems(calendar: AdminCupCalendar | undefined, incidents: unknown): AttentionItem[] {
  const incident = incidentItem(incidents)
  return [...(incident ? [incident] : []), ...cupItems(calendar)]
}

export function adminAttention(calendar: AdminCupCalendar | undefined, incidents: unknown, open: (id: string, week?: number) => void): HTMLElement {
  const items = attentionItems(calendar, incidents)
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

export function paintBadges(nav: HTMLElement, reports: number, calendar: AdminCupCalendar | undefined, incidents: unknown): void {
  const ids = new Set(attentionItems(calendar, incidents).map(item => item.id))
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
