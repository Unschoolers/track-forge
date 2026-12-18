import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { element } from '@/ui/dom'
import { adminAttention, paintBadges } from './adminAttention'
import { createHomeSchedule } from './homeSchedule'
import { decodeHomeIncidents } from './operations/incidentFeed'

type Read = (body: Record<string, unknown> | undefined, route: string) => Promise<unknown>

export function createLiveOverview(nav: HTMLElement, read: Read, open: (id: string, week?: number) => void) {
  const notices = element('div', 'admin-home-notices')
  const monitoring = element('p', 'admin-muted')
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
    const panel = adminAttention(calendar, incidents, open)
    notices.replaceChildren(panel)
    notices.hidden = panel.hidden
    paintBadges(nav, reports, calendar, incidents)
  }

  async function refreshIncidents(explicit: boolean) {
    if (!explicit && Date.now() - checked < 60_000) return
    const ticket = ++generation
    checked = Date.now()
    try {
      const value = await read({ window: '24h', severity: 'degraded' }, 'incidents/list')
      if (ticket !== generation) return
      incidents = decodeHomeIncidents(value)
      monitoring.textContent = incidents.status === 'unavailable' ? 'Incident monitoring unavailable.' : ''
    } catch (error) {
      if (ticket !== generation) return
      incidents = undefined
      monitoring.textContent = error instanceof Error ? error.message : 'Incident monitoring unavailable.'
    }
    update()
  }

  function reset() {
    generation++
    checked = reports = 0
    incidents = undefined
    monitoring.textContent = ''
    schedule.reset()
  }

  return {
    rewardFailures: () => incidents?.status === 'available' && (incidents.uncheckedRewardReconciliationGroups ?? incidents.rewardReconciliationGroups) > 0,
    notices, monitoring, banner: schedule.element, readCalendar: schedule.read, reset, refreshIncidents,
    refresh(explicit = false) { return Promise.all([schedule.refresh(), refreshIncidents(explicit)]) },
    setReports(count: number) { reports = count; update() },
  }
}
