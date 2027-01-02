import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { element } from '@/ui/dom'
import { adminAttention, paintBadges } from './adminAttention'
import { createHomeSchedule } from './homeSchedule'
import { decodeHomeIncidents } from './operations/incidentFeed'

const PAYMENT_REFRESH_MS = 60_000

type Read = (body: Record<string, unknown> | undefined, route: string) => Promise<unknown>

export function createLiveOverview(nav: HTMLElement, read: Read, open: (id: string, week?: number) => void) {
  const notices = element('div', 'admin-home-notices')
  let overdue: number | null | undefined
  let urgent = false
  let billingGeneration = 0
  let lastPaymentCheck = 0
  let calendar: AdminCupCalendar | undefined
  let incidents: ReturnType<typeof decodeHomeIncidents> | undefined
  let checked = 0
  let generation = 0
  let reports = 0
  const schedule = createHomeSchedule(() => read(undefined, 'cup-calendar'), week => open('cups', week), value => {
    calendar = value
    update()
  }, body => read(body, 'cup-drafts'))

  function update() {
    const panel = adminAttention(calendar, incidents, open, { reports, urgent, overdue })
    notices.replaceChildren(panel)
    notices.hidden = panel.hidden
    paintBadges(nav, reports, calendar, incidents, overdue)
  }

  async function refreshIncidents(explicit: boolean) {
    if (!explicit && Date.now() - checked < 60_000) return
    const ticket = ++generation
    checked = Date.now()
    try {
      const value = await read({ window: '24h', severity: 'degraded' }, 'incidents/list')
      if (ticket !== generation) return
      incidents = decodeHomeIncidents(value)
    } catch {
      if (ticket !== generation) return
      incidents = { status: 'unavailable' }
    }
    update()
  }

  async function refreshPayments(explicit: boolean) {
    if (!explicit && Date.now() - lastPaymentCheck < PAYMENT_REFRESH_MS) return
    const ticket = ++billingGeneration
    lastPaymentCheck = Date.now()
    try {
      const value = await read(undefined, 'billing?summary=overdue')
      if (ticket !== billingGeneration) return
      overdue = value && typeof value === 'object' && 'overdue' in value && typeof value.overdue === 'number' &&
        Number.isSafeInteger(value.overdue) && value.overdue >= 0 ? value.overdue : null
    } catch {
      if (ticket !== billingGeneration) return
      overdue = null
    }
    update()
  }

  function reset() {
    billingGeneration++
    lastPaymentCheck = 0
    overdue = undefined
    urgent = false
    calendar = undefined
    generation++
    checked = reports = 0
    incidents = undefined
    schedule.reset()
    update()
  }

  return {
    rewardFailures: () => incidents?.status === 'available' && (incidents.uncheckedRewardReconciliationGroups ?? incidents.rewardReconciliationGroups) > 0,
    notices, banner: schedule.element, readCalendar: schedule.read, reset, refreshIncidents,
    refresh(explicit = false) { return Promise.all([schedule.refresh(), refreshIncidents(explicit), refreshPayments(explicit)]) },
    setReports(count: number, priority = false) { reports = count; urgent = priority; update() },
  }
}
