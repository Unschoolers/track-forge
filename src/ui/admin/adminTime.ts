import { element } from '@/ui/dom'
import './adminTime.css'

const localTime = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

const localDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export function adminDate(time: number): string { return localDay.format(time) }

/** Local time is visible immediately. Expand to inspect the exact UTC instant. */
export function adminTime(time: number): HTMLElement {
  const date = new Date(time)
  if (!Number.isFinite(date.getTime())) return element('span', 'admin-time', 'Time unavailable')
  const details = element('details', 'admin-time')
  const summary = element('summary', 'admin-time-local', localTime.format(date))
  summary.title = 'Show exact UTC time'
  const exact = element('time', 'admin-time-utc', `UTC · ${date.toISOString()}`)
  exact.dateTime = date.toISOString()
  details.append(summary, exact)
  return details
}
