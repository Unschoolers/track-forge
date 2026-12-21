import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { isWeeklyCupId } from '@/domain/race/cupLeaderboard'
import { element } from '@/ui/dom'
import { seasonWeekLabel } from './cupScheduleSummary'

const DAY_MS = 86_400_000
const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** The publication key is a nominal Monday. Only the owner calendar can tell us when it runs. */
export function createDraftSchedule(panel: HTMLElement) {
  let calendar: AdminCupCalendar | undefined

  function describeDate(date: string): string {
    if (!date) return ''
    const startsAt = Date.parse(`${date}T00:00:00Z`)
    const week = startsAt / DAY_MS
    if (!isWeeklyCupId(week)) return 'Choose a Monday from the Cup schedule.'
    const slot = calendar?.slots.find(item => item.configuration.snapshot.week === week)
    const season = seasonWeekLabel(week, undefined, slot?.season)
    if (!slot) return `${season} · Race dates unavailable`
    const window = slot.configuration.effectiveWindow ?? slot.configuration.snapshot
    const forecast = slot.admission === 'unpublished' || slot.admission === 'automatic'
    return `${season} · ${forecast ? 'Forecast' : 'Race window'} (local) · ${local.formatRange(window.startsAt, window.endsAt)}`
  }

  function hint(source: string | HTMLInputElement) {
    const note = element('p', 'admin-cup-timing')
    function update() {
      const date = typeof source === 'string' ? source : source.value
      note.dataset.cupDate = date
      note.textContent = describeDate(date)
    }
    if (typeof source !== 'string') source.addEventListener('input', update)
    update()
    return note
  }

  function sync(next?: AdminCupCalendar) {
    calendar = next
    for (const hint of panel.querySelectorAll<HTMLElement>('[data-cup-date]')) {
      hint.textContent = describeDate(hint.dataset.cupDate ?? '')
    }
  }
  return { hint, sync }
}
