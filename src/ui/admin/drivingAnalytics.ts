import { createUiSurface, element } from '@/ui/dom'
import { analyticsCount, analyticsObject } from './analyticsData'
import { distributionRows } from './analyticsCharts'
import { analyticsDuration, analyticsRate } from './analyticsInsights'

const DAY_MS = 86_400_000
const periods = [1, 7, 30]
const invalid = 'Invalid driving report.'

function readPeriod(value: unknown, index: number) {
  const data = analyticsObject(value)
  const days = analyticsCount(data.days)
  const players = analyticsCount(data.players)
  const totalMs = analyticsCount(data.totalMs)
  if (days !== periods[index] || !Array.isArray(data.frequency) || data.frequency.length !== days)
    throw new Error(invalid)
  const frequency = data.frequency.map(analyticsCount)
  const driverDays = frequency.reduce((sum, count, i) => sum + count * (i + 1), 0)
  if (frequency.reduce((a, b) => a + b, 0) !== players || totalMs > driverDays * DAY_MS || totalMs < driverDays)
    throw new Error(invalid)
  return { days, players, totalMs, frequency }
}

type Period = ReturnType<typeof readPeriod>

function decodeDriving(value: unknown) {
  const data = analyticsObject(value)
  if (data.report !== 'driving' || !Array.isArray(data.windows)) throw new Error(invalid)
  const windows = data.windows.map(readPeriod)
  if (data.caughtUpAt === null && data.trackingStartedAt === null && !windows.length) return null
  const sync = analyticsCount(data.caughtUpAt)
  const start = analyticsCount(data.trackingStartedAt)
  const end = Math.floor(sync / DAY_MS) * DAY_MS
  const expected = periods.filter(days => end - days * DAY_MS >= start)
  if (start > sync || windows.length !== expected.length) throw new Error(invalid)
  return { windows, end, start }
}

function daysPlayed({ frequency, days }: Period) {
  const groups = days === 7 ? [1, 2, 3, 4, 5, 6, 7] : [1, 3, 7, 14, 21, 29, 30]
  return distributionRows(groups.map((last, index) => {
    const first = (groups[index - 1] ?? 0) + 1
    const range = first === last ? String(last) : `${first}–${last}`
    return { label: last === 1 ? '1 day' : `${range} days`,
      value: frequency.slice(first - 1, last).reduce((a, b) => a + b, 0),
      color: last === days ? 'var(--tf-accent)' : '#83bafa' }
  }))
}

function regulars(windows: Period[]) {
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  const heading = element('div', 'admin-section-heading')
  const select = element('select', 'data-account-range')
  select.setAttribute('aria-label', 'Days raced period')
  for (const item of windows) {
    const option = element('option', '', `${item.days} days`)
    option.value = String(item.days)
    select.append(option)
  }
  heading.append(element('h2', '', 'Days raced'))
  if (windows.length > 1) heading.append(select)
  else heading.append(element('span', 'admin-muted', '7 days'))
  const output = element('div', 'data-regulars')
  output.setAttribute('aria-live', 'polite')
  function update() {
    const period = windows[select.selectedIndex]
    if (!period) return
    if (!period.players) {
      output.replaceChildren(element('p', 'admin-muted', 'No driving recorded in this period.'))
      return
    }
    const daily = period.frequency.at(-1) ?? 0
    const summary = element('div')
    summary.append(element('strong', '', analyticsRate(daily, period.players)),
      element('span', '', `${daily} of ${period.players} raced every day`))
    output.replaceChildren(summary, daysPlayed(period))
  }
  select.addEventListener('change', update)
  update()
  card.append(heading, output)
  return card
}

function averageRow({ days, players, totalMs }: Period) {
  const row = element('div', 'data-driving-row')
  row.append(element('span', '', days === 1 ? '1 day' : `${days} days`),
    element('strong', '', players ? analyticsDuration(totalMs / players) : '—'),
    element('span', 'admin-muted', `${players.toLocaleString()} ${players === 1 ? 'racer' : 'racers'}`))
  return row
}

function renderDriving(value: unknown) {
  const data = decodeDriving(value)
  const grid = createUiSurface('div', 'data-grid', 'dense')
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  card.append(element('h2', '', 'Driving time per racer'))
  grid.append(card)
  if (!data) {
    card.append(element('p', 'admin-muted', 'Waiting for the first driving time sync.'))
    return grid
  }
  const { windows, end, start } = data
  const stale = Date.now() - end > DAY_MS + 3_600_000
  const through = new Date(end - DAY_MS).toISOString().slice(0, 10)
  if (windows.length) card.append(element('p', stale ? 'data-warning' : 'admin-muted',
    `${stale ? 'Delayed · ' : ''}Complete UTC days through ${through}`))
  card.append(...windows.map(averageRow))
  const next = periods[windows.length]
  if (next) {
    const date = new Date((Math.ceil(start / DAY_MS) + next) * DAY_MS).toISOString().slice(0, 10)
    card.append(element('p', stale ? 'data-warning' : 'admin-muted', `First full ${next}-day report due ${date} UTC.`))
  }
  card.append(element('p', 'admin-muted',
    'Estimated race time divided by distinct racers in each period. Includes restarts and quits. Only updated clients that sync driving time count.'))
  if (windows.length > 1) grid.append(regulars(windows.slice(1)))
  return grid
}

export function drivingPanel(request: () => Promise<unknown>, current: () => boolean) {
  const root = createUiSurface('section', 'data-results data-driving', 'dense')
  root.append(element('p', 'admin-muted', 'Loading driving time…'))
  void request().then(value => {
    if (current()) root.replaceChildren(renderDriving(value))
  }).catch(error => {
    if (current()) root.replaceChildren(element('p', 'data-warning',
      error instanceof Error ? `Driving time unavailable. ${error.message}` : 'Driving time unavailable.'))
  })
  return root
}
