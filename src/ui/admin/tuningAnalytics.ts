import { CAR_IDS, isCarId, type CarId } from '@/domain/carId'
import {
  decodeUsedSetup, TUNING_LEVELS, TUNING_MODES, TUNING_TOP_LIMIT, TUNING_WINDOWS, tuningAttributes, tuningPoints,
  type TuningGroup, type TuningMode, type TuningWindow, type TuningWindowDays, type UsedSetup,
} from '@/domain/race/tuningAnalytics'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { DRIFT_LABELS, TUNING_STAT_LABELS } from '@/ui/components/tuningStatPresentation'
import { button, createUiSurface, element, labelGroup, selectWithOptions } from '@/ui/dom'
import { analyticsCount, analyticsObject } from './analyticsData'
import { adminMetric } from './adminComponents'
import { adminTime } from './adminTime'
import './tuningAnalytics.css'

const INVALID = 'Invalid tuning analytics response.'
const PERCENT = 100
const STRONG_HEAT_PERCENT = 50
const labels: Readonly<Record<string, string>> = { ...TUNING_STAT_LABELS, ...DRIFT_LABELS }

function statLabel(mode: TuningMode, key: string) {
  if (key === 'braking' && mode === 'race') return TUNING_STAT_LABELS.braking
  return labels[key] ?? key
}

function isMode(value: unknown): value is TuningMode { return value === 'race' || value === 'drift' }

function decodeTop(value: unknown, mode: TuningMode, players: number) {
  if (!Array.isArray(value) || value.length > TUNING_TOP_LIMIT) throw new Error(INVALID)
  const rows = value.map(raw => {
    const row = analyticsObject(raw)
    const setup = decodeUsedSetup(row.setup)
    const count = analyticsCount(row.players)
    if (!setup || setup.mode !== mode || setup.tuning === null || !count) throw new Error(INVALID)
    return { setup, players: count }
  })
  if (rows.reduce((sum, row) => sum + row.players, 0) > players) throw new Error(INVALID)
  return rows
}

function decodeHeat(value: unknown, mode: TuningMode, players: number) {
  if (!Array.isArray(value) || value.length !== tuningAttributes(mode).length) throw new Error(INVALID)
  return value.map(raw => {
    if (!Array.isArray(raw) || raw.length !== TUNING_LEVELS) throw new Error(INVALID)
    const counts = raw.map(analyticsCount)
    if (counts.reduce((sum, count) => sum + count, 0) !== players) throw new Error(INVALID)
    return counts
  })
}

function decodeGroup(raw: unknown): TuningGroup {
  const row = analyticsObject(raw)
  if (!isMode(row.mode) || !isCarId(row.car)) throw new Error(INVALID)
  const players = analyticsCount(row.players), stock = analyticsCount(row.stock)
  if (stock > players || (row.mode === 'drift' && stock)) throw new Error(INVALID)
  const tuned = players - stock
  return { mode: row.mode, car: row.car, players, stock, heat: decodeHeat(row.heat, row.mode, tuned),
    top: decodeTop(row.top, row.mode, tuned) }
}

function decodeWindow(value: unknown, index: number): TuningWindow {
  const raw = analyticsObject(value)
  const days = TUNING_WINDOWS[index]
  if (!days || raw.days !== days || !Array.isArray(raw.groups) || raw.groups.length !== CAR_IDS.length * TUNING_MODES.length) throw new Error(INVALID)
  const groups = raw.groups.map(decodeGroup)
  if (new Set(groups.map(row => `${row.mode}:${row.car}`)).size !== groups.length) throw new Error(INVALID)
  const counts = analyticsObject(raw.players)
  const players = { race: analyticsCount(counts.race), drift: analyticsCount(counts.drift) }
  if (groups.some(group => group.players > players[group.mode])) throw new Error(INVALID)
  return { days, groups, players }
}

export function decodeTuningReport(value: unknown) {
  const raw = analyticsObject(value)
  if (raw.report !== 'tuning' || !Array.isArray(raw.windows)) throw new Error(INVALID)
  if (raw.caughtUpAt === null && !raw.windows.length) return null
  if (raw.windows.length !== TUNING_WINDOWS.length) throw new Error(INVALID)
  return { caughtUpAt: analyticsCount(raw.caughtUpAt), windows: raw.windows.map(decodeWindow) }
}

function percent(count: number, total: number) { return total ? Math.round(count * PERCENT / total) : 0 }

function heatCell(count: number, total: number, label: string, points: number) {
  const cell = element('td', 'tuning-cell', count ? String(percent(count, total)) : '—')
  const share = percent(count, total)
  cell.style.setProperty('--tuning-intensity', `${share}%`)
  cell.setAttribute('aria-label', `${label}, ${points} points: ${count} players (${share}%)`)
  cell.title = `${count} players · ${share}%`
  if (share >= STRONG_HEAT_PERCENT) cell.classList.add('tuning-cell--strong')
  return cell
}

function heatmap(group: TuningGroup) {
  const card = createUiSurface('section', 'admin-case tuning-card', 'dense')
  const table = element('table', 'tuning-heatmap')
  const header = element('tr')
  header.append(element('th', '', 'Stat'))
  for (let i = 1; i <= TUNING_LEVELS; i++) header.append(element('th', '', String(i)))
  const head = element('thead'); head.append(header)
  const body = element('tbody')
  group.heat.forEach((counts, i) => {
    const key = tuningAttributes(group.mode)[i]
    const label = key ? statLabel(group.mode, key) : ''
    const row = element('tr')
    const title = element('th', '', label); title.scope = 'row'
    row.append(title, ...counts.map((count, index) => heatCell(count, group.players - group.stock, label, index + 1)))
    body.append(row)
  })
  table.append(head, body)
  card.append(element('h3', '', 'Stat distribution'), element('p', 'admin-muted', 'Percentage of tuned drivers at each point value.'), table)
  return card
}

function setupLine(setup: UsedSetup, count: number, total: number) {
  const root = element('div', 'tuning-setup')
  const header = element('div', 'tuning-setup-header')
  const name = setup.mode === 'race' ? setup.tuning?.revision ?? 'Stock' : 'Drift setup'
  header.append(element('strong', '', `${count} player${count === 1 ? '' : 's'} · ${percent(count, total)}%`), element('span', 'admin-muted', name))
  const points = element('div', 'tuning-points')
  const attributes = tuningAttributes(setup.mode)
  tuningPoints(setup).forEach((value, i) => {
    const key = attributes[i]
    if (!key) return
    const stat = element('div', 'tuning-point')
    stat.append(element('span', 'admin-muted', statLabel(setup.mode, key)), element('strong', '', String(value)))
    points.append(stat)
  })
  root.append(header, points)
  return root
}

function carReport(group: TuningGroup, total: number) {
  const root = element('div', 'tuning-results')
  const metrics = createUiSurface('div', 'tuning-metrics', 'dense')
  metrics.append(adminMetric('Unique drivers · all cars', String(total)), adminMetric('Drivers · this car', String(group.players)))
  if (group.mode === 'race') metrics.append(adminMetric('Stock drivers', String(group.stock)))
  root.append(metrics)
  if (!group.players) {
    root.append(element('p', 'admin-muted', 'No completed setups recorded in this window.'))
    return root
  }
  const popular = createUiSurface('section', 'admin-case tuning-card', 'dense')
  popular.append(element('h3', '', 'Popular tuned setups'), element('p', 'admin-muted', 'Share of all drivers using this car.'))
  for (const row of group.top) popular.append(setupLine(row.setup, row.players, group.players))
  if (!group.top.length) popular.append(element('p', 'admin-muted', 'No custom allocations recorded.'))
  if (group.players > group.stock) root.append(heatmap(group))
  root.append(popular)
  return root
}

export function renderTuningAnalytics(value: unknown) {
  const data = decodeTuningReport(value)
  const root = createUiSurface('section', 'tuning-analytics', 'dense')
  root.append(element('h2', '', 'Tuning analytics'))
  if (!data) { root.append(element('p', 'admin-muted', 'Waiting for the first daily tuning snapshot.')); return root }
  let mode: TuningMode = 'race', car: CarId = 'blue', days: TuningWindowDays = TUNING_WINDOWS[1]
  const modeGroup = labelGroup(createUiSurface('div', 'tuning-mode', 'dense'), 'Tuning discipline')
  const buttons = TUNING_MODES.map(item => button(item === 'race' ? 'Race' : 'Drift', `tuning-${item}`, () => { mode = item; render() }, 'tf-menu-action'))
  modeGroup.append(...buttons)
  const range = selectWithOptions('admin-announcement-input', TUNING_WINDOWS.map(item => [String(item), `Last ${item} day${item === 1 ? '' : 's'}`] as const), 'Tuning period')
  range.value = String(days)
  const cars = selectWithOptions('admin-announcement-input', CAR_IDS.map(item => [item, vehicleBodyLabel(item)] as const), 'Tuning car')
  cars.value = car
  const filters = element('div', 'tuning-filters'); filters.append(cars, range)
  const image = element('img', 'tuning-car-art'); image.alt = ''
  const heading = element('div', 'tuning-heading'); const title = element('strong'); heading.append(image, title)
  const output = element('div', 'tuning-results')
  const snapshot = element('div', 'tuning-updated'); snapshot.append(element('span', 'admin-muted', 'Daily snapshot'), adminTime(data.caughtUpAt))
  root.append(snapshot, element('p', 'admin-muted', 'Latest completed setup per driver and car. Career Race is client-reported; Solo Drift is replay-verified. Other modes and historical runs are excluded.'), modeGroup, filters, heading, output)
  cars.addEventListener('change', () => { if (isCarId(cars.value)) { car = cars.value; render() } })
  range.addEventListener('change', () => { days = TUNING_WINDOWS.find(item => String(item) === range.value) ?? TUNING_WINDOWS[1]; render() })
  function render() {
    buttons.forEach((control, i) => { control.setAttribute('aria-pressed', String(TUNING_MODES[i] === mode)) })
    image.src = vehicleBitmapUrl(car)
    title.textContent = vehicleBodyLabel(car)
    const window = data?.windows.find(item => item.days === days)
    const group = window?.groups.find(item => item.car === car && item.mode === mode)
    if (group && window) output.replaceChildren(carReport(group, window.players[mode]))
  }
  render()
  return root
}
