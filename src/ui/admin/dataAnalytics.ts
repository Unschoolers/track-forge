import { button, createUiSurface, element, labelGroup, selectWithOptions } from '@/ui/dom'
import { renderTuningAnalytics } from './tuningAnalytics'
import { drivingPanel } from './drivingAnalytics'
import { createAnalyticsPanel } from './analyticsPanel'
import { decodeReport, type Report } from './analyticsData'
import { renderCupAnalytics } from './cupAnalytics'
import { renderReport } from './analyticsCharts'
import { renderSeasonAnalytics } from './seasonAnalytics'
import { renderPayments, type PaymentAction } from './payments'
import './dataAnalytics.css'

type View = Report | 'players' | 'cup' | 'season' | 'payments' | 'tuning'
const views = [['economy', 'Economy'], ['activity', 'Gameplay'], ['tuning', 'Tuning'], ['players', 'Players'], ['cup', 'Cups'], ['season', 'Season'], ['payments', 'Payments']] as const
const snapshotViews = new Set<View>(['cup', 'season', 'tuning'])
const periods = [1, 7, 30]
const today = () => new Date().toISOString().slice(0, 10)

function reportPicker(choose: (view: View) => void) {
  const select = selectWithOptions('data-report-select', views, 'Analytics report')
  select.addEventListener('change', () => {
    const selected = views[select.selectedIndex]
    if (selected) choose(selected[0])
  })
  return select
}

export function createDataAnalytics(read: (path: string) => Promise<unknown>, current: () => boolean, metrics?: () => Promise<unknown>, initial: View = 'economy', paymentAction?: PaymentAction) {
  const root = createUiSurface('section', 'data-analytics', 'dense')
  const controls = createUiSurface('div', 'data-controls')
  const reports = element('div', 'data-report-controls')
  const tabs = labelGroup(createUiSurface('div', 'data-tabs data-report-tabs', 'dense'), 'Analytics report')
  const filters = createUiSurface('div', 'data-filters', 'dense')
  const range = createUiSurface('div', 'data-tabs', 'dense')
  const end = element('input', 'admin-announcement-input')
  end.type = 'date'
  end.max = end.value = today()
  end.min = '1970-01-01'
  end.setAttribute('aria-label', 'Period ending in UTC')
  const output = createUiSurface('div', 'data-output', 'dense')
  output.setAttribute('aria-live', 'polite')
  let serial = 0
  let view: View = initial
  let days = 7
  const choose = (next: View) => { view = next; void load() }
  const picker = reportPicker(choose)
  const actions = views.map(([id, title]) => button(title, `analytics-${id}`, () => choose(id), 'tf-menu-action'))
  const windows = periods.map(size => button(size === 1 ? '1 day' : `${size} days`, `analytics-${size}`, () => {
    days = size
    void load()
  }, 'tf-menu-action'))
  const refresh = button('Refresh', 'analytics-refresh', () => void load(), 'tf-menu-action')
  const label = element('label', 'data-end', 'Ending · UTC')
  label.append(end)
  tabs.append(...actions)
  reports.append(tabs, picker, refresh)
  range.append(...windows)
  filters.append(range, label)
  controls.append(reports, filters)
  root.append(controls, output)
  end.addEventListener('change', () => void load())

  async function load() {
    const id = ++serial
    const active = () => current() && id === serial
    picker.value = view
    actions.forEach((action, index) => { action.setAttribute('aria-pressed', String(views[index]?.[0] === view)) })
    windows.forEach((action, index) => { action.setAttribute('aria-pressed', String(periods[index] === days)) })
    const snapshot = snapshotViews.has(view)
    filters.hidden = snapshot || view === 'players'
    range.hidden = label.hidden = snapshot
    if (view === 'players') {
      output.replaceChildren(createAnalyticsPanel(() => read('analytics?accounts=1'), active),
        drivingPanel(() => read('analytics?report=driving'), active))
      return
    }
    if (!snapshot && !validEnd()) {
      output.replaceChildren(element('p', 'data-warning', 'Choose a valid date through today.'))
      return
    }
    const selected = view
    output.replaceChildren(element('p', 'admin-muted', 'Loading report…'))
    try {
      const query = snapshot ? `report=${selected}` : new URLSearchParams({ report: selected, days: String(days), end: end.value })
      const route = selected === 'payments' ? 'billing' : 'analytics'
      const value = await read(`${route}?${query}`)
      if (active()) output.replaceChildren(render(value, selected, active))
    } catch (error) {
      if (active()) output.replaceChildren(element('p', 'data-warning', error instanceof Error ? error.message : 'Report unavailable.'))
    }
  }

  function render(value: unknown, selected: Exclude<View, 'players'>, active: () => boolean) {
    if (selected === 'tuning') return renderTuningAnalytics(value)
    if (selected === 'payments') return renderPayments(value, active, paymentAction)
    if (selected === 'cup') return renderCupAnalytics(value)
    if (selected === 'season') return renderSeasonAnalytics(value, active, metrics)
    return renderReport(decodeReport(value, selected, days))
  }

  function validEnd() {
    end.max = today()
    return Boolean(end.value) && end.validity.valid
  }

  void load()
  return root
}
