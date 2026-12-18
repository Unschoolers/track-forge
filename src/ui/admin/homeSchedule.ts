import type { PreviewRequest } from './homeCoursePreviews'
import { decodeAdminCupCalendar, type AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { button, element } from '@/ui/dom'
import { createHomeCupBanner } from './homeCupBanner'

/** Home and Studio share the same owner endpoint. A newer read or logout retires old responses. */
export function createHomeSchedule(
  request: () => Promise<unknown>,
  open: (week?: number) => void,
  changed: (calendar?: AdminCupCalendar) => void,
  preview?: PreviewRequest,
) {
  const host = element('div', 'admin-schedule-host')
  let sequence = 0
  let currentWeek: number | undefined
  let rollover: ReturnType<typeof setTimeout> | undefined

  function reset() {
    sequence++
    clearTimeout(rollover)
    currentWeek = undefined
    host.removeAttribute('aria-busy')
    host.replaceChildren()
    changed()
  }

  function show(calendar: AdminCupCalendar) {
    const previous = host.querySelector<HTMLElement>('[data-week]')
    const selected = Number(previous?.dataset.week)
    const followCurrent = selected === currentWeek
    const banner = createHomeCupBanner(calendar, open, followCurrent ? undefined : selected, preview)
    if (banner.dataset.week === previous?.dataset.week && previous?.querySelector('.admin-banner-details[open]')) {
      banner.querySelector('details.admin-banner-details')?.setAttribute('open', '')
    }
    host.replaceChildren(banner)
    currentWeek = calendar.currentWeek
    const active = calendar.slots[0]?.configuration
    const endsAt = active?.effectiveWindow?.endsAt ?? active?.snapshot.endsAt
    // A badly skewed device clock must never overflow the browser timer.
    const delay = (endsAt ?? 0) - Date.now()
    if (delay > 0 && delay <= 14 * 86_400_000) {
      rollover = setTimeout(() => {
        if (host.isConnected && !document.hidden) void refresh()
      }, delay + 1000)
    }
  }

  async function read(forStudio: boolean) {
    host.setAttribute('aria-busy', 'true')
    const ticket = ++sequence
    clearTimeout(rollover)
    try {
      const calendar = decodeAdminCupCalendar(await request())
      if (!calendar) throw new Error('Invalid calendar response.')
      if (ticket === sequence) {
        show(calendar)
        changed(calendar)
      }
      return calendar
    } catch (error) {
      if (ticket === sequence) {
        changed()
        host.replaceChildren(element('p', 'admin-muted', error instanceof Error ? `Cup schedule unavailable. ${error.message}` : 'Cup schedule unavailable.'),
          button('Retry schedule', 'admin-schedule-retry', () => { void refresh() }, 'tf-menu-action'),
          button('Open Cup Studio', 'admin-schedule-studio', () => open(), 'tf-menu-action'))
      }
      if (forStudio) throw error
    } finally {
      if (ticket === sequence) host.removeAttribute('aria-busy')
    }
  }

  async function refresh() {
    if (!host.querySelector('[data-week]')) host.textContent = 'Loading Cup schedule…'
    await read(false)
  }
  return { element: host, refresh, read: () => read(true), reset }
}
