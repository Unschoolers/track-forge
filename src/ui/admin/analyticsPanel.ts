import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { comparisonChart, distributionRows } from './analyticsCharts'
import { analyticsRate } from './analyticsInsights'
import { decodeActivity, type PlayerReport, type PlayerWindow } from './playerAnalyticsData'

export { decodeActivity } from './playerAnalyticsData'

function activityRow({ days, count, newPlayers }: PlayerWindow, scale: number) {
  const row = element('div', 'admin-analytics-row')
  const track = element('div', 'admin-analytics-track')
  const bar = element('div', 'admin-analytics-bar')
  bar.style.setProperty('--activity-fill-percent', `${count / scale * 100}%`)
  bar.setAttribute('role', 'meter')
  bar.setAttribute('aria-label', `Estimated active players over ${days} days`)
  bar.setAttribute('aria-valuemin', '0')
  bar.setAttribute('aria-valuemax', String(scale))
  bar.setAttribute('aria-valuenow', String(count))
  if (newPlayers !== null) {
    const overlay = element('div', 'data-new-bar')
    overlay.style.width = `${newPlayers / Math.max(count, 1) * 100}%`
    bar.append(overlay)
    bar.setAttribute('aria-valuetext', `${count} active, including ${newPlayers} new`)
  }
  track.append(bar)
  row.append(element('span', '', `${days} days`), element('strong', 'data-new', newPlayers?.toLocaleString() ?? '—'),
    element('strong', 'data-active', count.toLocaleString()),
    element('span', 'admin-muted', newPlayers === null ? '—' : analyticsRate(newPlayers, count)), track)
  return row
}

function playerComparison({ lastDay, windows, caveat }: PlayerReport) {
  const card = createUiSurface('section', 'admin-case data-card data-player-comparison', 'dense')
  if (lastDay) {
    const metrics = createUiSurface('div', 'data-metrics', 'dense')
    metrics.append(adminMetric('New players', lastDay.newPlayers ?? '—'), adminMetric('Active players', lastDay.count))
    card.append(element('h2', '', 'Last 24 hours'), metrics)
  } else card.append(element('h2', '', 'Estimated active players'))
  const rows = element('div', 'admin-analytics-rows')
  const labels = element('div', 'data-window-heading admin-muted')
  labels.append(element('span', '', 'Period'), element('span', 'data-new', 'New'), element('span', 'data-active', 'Active'),
    element('span', '', '% new'))
  const scale = Math.max(1, ...windows.map(row => row.count))
  rows.append(labels, ...windows.map(window => activityRow(window, scale)))
  const guidance = lastDay
    ? 'Active includes new players. First syncs before tracking began are unknown.'
    : 'New player counts are unavailable on this server.'
  const details = element('details', 'data-method')
  details.append(element('summary', '', 'How players are counted'),
    element('p', 'admin-muted', 'A profile is new at its first online sync. Guests count once, even after linking an account. Periods overlap.'),
    element('p', 'admin-muted', caveat))
  card.append(rows, element('p', 'admin-muted', guidance), details)
  return card
}

function accountBreakdown({ providers }: PlayerWindow) {
  if (!providers) return element('p', 'data-warning', 'Account mix unavailable. Refresh to retry.')
  const { email, google, guest, unknown } = providers
  const chart = distributionRows([
    { label: 'Email OTP', value: email, color: '#78c4ff' },
    { label: 'Google', value: google, color: '#8ce0bb' },
    { label: 'Guest', value: guest, color: '#ffab76' },
    ...(unknown ? [{ label: 'Unknown', value: unknown, color: 'var(--tf-muted)' }] : []),
  ])
  const share = email + google ? `${analyticsRate(email, email + google)} of registered players use email OTP. ` : ''
  chart.append(element('p', 'admin-muted', `${share}Grouped by current sign-in method.`))
  return chart
}

function accountMix({ windows, lastDay }: PlayerReport) {
  const choices = lastDay ? [lastDay, ...windows] : windows
  const select = element('select', 'data-account-range')
  select.setAttribute('aria-label', 'Active accounts period')
  for (const item of choices) {
    const option = element('option', '', item.days === 1 ? '24 hours' : `${item.days} days`)
    option.value = String(item.days)
    select.append(option)
  }
  select.value = '7'
  const card = createUiSurface('section', 'admin-case data-card data-accounts', 'dense')
  const heading = element('div', 'admin-section-heading')
  heading.append(element('h2', '', 'Active accounts'), select)
  const output = element('div')
  output.setAttribute('aria-live', 'polite')
  const show = () => {
    const choice = choices[select.selectedIndex]
    if (!choice) return
    const chart = accountBreakdown(choice)
    output.replaceChildren(chart)
  }
  select.addEventListener('change', show)
  show()
  card.append(heading, output)
  return card
}

function launchChart(launch: NonNullable<PlayerReport['launch']>) {
  const chart = comparisonChart('Who raced after first sync?', [
    { label: 'First 24 hours', ...launch.firstDay, color: '#ffab76' },
    { label: '24–48 hours', ...launch.nextDay, color: '#78c4ff' },
    { label: 'Day 7', ...launch.daySeven, color: '#8ce0bb' },
  ])
  chart.append(element('p', 'admin-muted',
    'Each bar counts new players who reported a finish in that window. Only profiles from the last 30 days with a full window count. Day 7 starts 168 hours after sync.'))
  return chart
}

export function createAnalyticsPanel(request: () => Promise<unknown>, isCurrent: () => boolean): HTMLElement {
  const panel = createUiSurface('section', 'data-results admin-analytics-panel', 'dense')
  panel.setAttribute('aria-label', 'New and active players')
  const status = element('p', 'admin-muted', 'Loading activity…')
  status.setAttribute('role', 'status')
  panel.append(status)
  void request().then(value => {
    if (!isCurrent()) return
    const data = decodeActivity(value)
    const grid = createUiSurface('div', 'data-grid', 'dense')
    const side = createUiSurface('div', 'data-side', 'dense')
    if (data.windows.some(row => row.providers !== undefined)) side.append(accountMix(data))
    if (data.launch) side.append(launchChart(data.launch))
    grid.append(playerComparison(data), side)
    panel.replaceChildren(grid)
  }).catch(error => {
    if (!isCurrent()) return
    status.textContent = error instanceof Error ? error.message : 'Activity analytics unavailable.'
  })
  return panel
}
