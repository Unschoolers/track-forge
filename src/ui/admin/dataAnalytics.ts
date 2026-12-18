import { button, createUiSurface, element } from '@/ui/dom'
import { createAnalyticsPanel } from './analyticsPanel'
import { decodeReport, type Report } from './analyticsData'
import { renderReport } from './analyticsCharts'
import './dataAnalytics.css'

type View = Report | 'players'
const views = [['economy', 'Economy'], ['activity', 'Gameplay'], ['players', 'Players']] as const
const periods = [1, 7, 30]
const today = () => new Date().toISOString().slice(0, 10)

export function createDataAnalytics(read: (path: string) => Promise<unknown>, current: () => boolean) {
  const root = createUiSurface('section', 'data-analytics', 'dense')
  const controls = createUiSurface('div', 'data-controls')
  const tabs = createUiSurface('div', 'data-tabs', 'dense')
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
  let view: View = 'economy'
  let days = 7
  const choose = (next: View) => { view = next; void load() }
  const actions = views.map(([id, title]) => button(title, `analytics-${id}`, () => choose(id), 'tf-menu-action'))
  const windows = periods.map(size => button(size === 1 ? '1 day' : `${size} days`, `analytics-${size}`, () => {
    days = size
    void load()
  }, 'tf-menu-action'))
  const refresh = button('Refresh', 'analytics-refresh', () => void load(), 'tf-menu-action')
  const label = element('label', 'data-end', 'Ending · UTC')
  label.append(end)
  tabs.append(...actions)
  range.append(...windows)
  filters.append(range, label, refresh)
  controls.append(tabs, filters)
  root.append(controls, output)
  end.addEventListener('change', () => void load())

  async function load() {
    const id = ++serial
    const active = () => current() && id === serial
    actions.forEach((action, index) => { action.setAttribute('aria-pressed', String(views[index]?.[0] === view)) })
    windows.forEach((action, index) => { action.setAttribute('aria-pressed', String(periods[index] === days)) })
    filters.hidden = view === 'players'
    if (view === 'players') {
      output.replaceChildren(createAnalyticsPanel(() => read('analytics'), active))
      return
    }
    end.max = today()
    if (!end.value || !end.validity.valid) {
      output.replaceChildren(element('p', 'data-warning', 'Choose a valid date through today.'))
      return
    }
    output.replaceChildren(element('p', 'admin-muted', 'Loading report…'))
    try {
      const query = new URLSearchParams({ report: view, days: String(days), end: end.value })
      const value = await read(`analytics?${query}`)
      if (active()) output.replaceChildren(renderReport(decodeReport(value, view, days)))
    } catch (error) {
      if (active()) output.replaceChildren(element('p', 'data-warning', error instanceof Error ? error.message : 'Report unavailable.'))
    }
  }
  void load()
  return root
}
