import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { breakdown, comparisonChart, distributionRows } from './analyticsCharts'
import { analyticsAverage, analyticsRate } from './analyticsInsights'
import { decodeServiceObservations } from './operations/serviceObservations'
import { type AdminPlayerData, playerRecord, validCount } from './playerData'

function decodeCupDailyLevels(data: AdminPlayerData, total: number, daily: number, cups: number, drivers: number) {
  if (data.cupDailyLevels === undefined || data.cupDailyLevels === null) return null
  const count = data.cupDailyLevels
  if (!validCount(count) || count > daily || count + cups > drivers * FORGE_PASS.levels ||
    daily - count > (total - drivers) * FORGE_PASS.levels)
    throw new Error('Invalid season cohort totals.')
  return count
}

function decodeSeason(value: unknown) {
  const data = playerRecord(value)
  if (data?.report !== 'season' || data.seasonId !== FORGE_PASS.id ||
    !(data.caughtUpAt === null || validCount(data.caughtUpAt)) ||
    !validCount(data.cupLevels) || !validCount(data.dailyLevels) || !validCount(data.cupDrivers) ||
    !Array.isArray(data.levels) || data.levels.length !== FORGE_PASS.levels + 1 || !data.levels.every(validCount))
    throw new Error('Invalid season analytics response.')
  const levels: number[] = data.levels
  const total = levels.reduce((sum, players) => sum + players, 0)
  const earned = levels.reduce((sum, players, index) => sum + index * players, 0)
  if (data.cupDrivers > total - (levels[0] ?? 0) || data.cupDrivers > data.cupLevels || earned !== data.cupLevels + data.dailyLevels)
    throw new Error('Invalid season level totals.')
  const cupDailyLevels = decodeCupDailyLevels(data, total, data.dailyLevels, data.cupLevels, data.cupDrivers)
  return { levels, total, earned, cupLevels: data.cupLevels, dailyLevels: data.dailyLevels,
    cupDrivers: data.cupDrivers, cupDailyLevels, synced: data.caughtUpAt }
}

type SeasonData = ReturnType<typeof decodeSeason>

function cohortComparison({ total, cupDrivers, cupDailyLevels, dailyLevels }: SeasonData) {
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  card.append(element('h2', '', 'Daily progress by Cup credits'))
  const withoutCup = total - cupDrivers
  if (cupDailyLevels === null) {
    card.append(element('p', 'admin-muted', 'Comparison available after the next season sync.'))
    return card
  }
  if (!cupDrivers || !withoutCup) {
    card.append(element('p', 'admin-muted', `${cupDrivers} of ${total} earned a Cup level. Comparison requires enrolled players in both groups.`))
    return card
  }
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  metrics.append(adminMetric('With Cup credits', analyticsAverage(cupDailyLevels, cupDrivers)),
    adminMetric('Without Cup credits', analyticsAverage(dailyLevels - cupDailyLevels, withoutCup)))
  card.append(element('p', 'admin-muted', 'Mean daily levels per enrolled player in each group.'), metrics,
    element('p', 'admin-muted', `Group sizes · ${cupDrivers} with Cup credits · ${withoutCup} without.`))
  return card
}

function milestoneCard({ levels, total }: SeasonData) {
  if (!total) {
    const card = createUiSurface('section', 'admin-case data-card', 'dense')
    card.append(element('h2', '', 'Pass milestones'))
    card.append(element('p', 'admin-muted', 'No enrolled players.'))
    return card
  }
  const rows = [1, Math.ceil(FORGE_PASS.levels / 2), FORGE_PASS.levels].map(level => ({
    label: `Level ${level}+`, total, value: levels.slice(level).reduce((sum, players) => sum + players, 0),
  }))
  const card = comparisonChart('Pass milestones', rows)
  const close = levels.slice(-4, -1).reduce((sum, players) => sum + players, 0)
  card.append(element('p', 'admin-muted', `${levels[0]} at level 0 · ${close} within 3 levels of finishing. Each bar includes everyone who reached that level.`))
  return card
}

async function rewardHealth(status: HTMLElement, read: () => Promise<unknown>, current: () => boolean) {
  try {
    const value = await read()
    if (!current()) return
    const { rows } = decodeServiceObservations(value)
    const rewards = rows.filter(row => row.operation === 'Reward acceptance' || row.operation === 'Reward reconciliation')
    const failures = rewards.reduce((sum, row) => sum + row.failures, 0)
    const requests = rewards.reduce((sum, row) => sum + row.observed, 0)
    status.textContent = requests ? `${failures} of ${requests} observed reward requests failed in the last 24 hours across all modes. Retries may have succeeded.`
      : 'No reward requests observed in the last 24 hours.'
    if (failures) status.className = 'data-warning'
  } catch (error) {
    if (current()) status.textContent = error instanceof Error ? error.message : 'Reward monitoring unavailable.'
  }
}

export function renderSeasonAnalytics(value: unknown, current: () => boolean, metrics?: () => Promise<unknown>) {
  const data = decodeSeason(value)
  const { total, levels, earned, dailyLevels, cupLevels, synced } = data
  const root = createUiSurface('section', 'data-results', 'dense')
  root.append(element('h2', '', FORGE_PASS.title))
  if (synced === null) {
    root.append(element('p', 'admin-muted', 'Waiting for the first season sync.'))
    return root
  }
  const hours = Date.now() < FORGE_PASS.endsAt ? 2 : 26
  const delayed = Date.now() - synced > hours * 3_600_000
  root.append(element('p', delayed ? 'data-warning' : 'admin-muted',
    `${delayed ? 'Delayed · ' : ''}Last sync · ${new Date(synced).toLocaleString()}`))
  const counts = createUiSurface('div', 'data-metrics', 'dense')
  const finished = levels[FORGE_PASS.levels] ?? 0
  counts.append(adminMetric('Enrolled', total), adminMetric('Mean level of enrolled players', analyticsAverage(earned, total)))
  const distribution = levels.flatMap((count, level) => count ? [{ label: `Level ${level}`, value: count }] : [])
  const details = element('details', 'data-method')
  details.append(element('summary', '', 'Players by level'), distributionRows(distribution))
  const milestones = milestoneCard(data)
  milestones.append(details)
  const sources = breakdown('Earned levels by source', [
    { label: 'Daily sets', value: dailyLevels, color: '#83bafa' }, { label: 'Cups', value: cupLevels },
  ], 'given')
  const totals = element('details', 'data-method')
  const metricsGrid = createUiSurface('div', 'data-metrics', 'dense')
  metricsGrid.append(adminMetric('Daily levels', dailyLevels), adminMetric('Cup levels', cupLevels),
    adminMetric('Cup share of earned levels', analyticsRate(cupLevels, earned)),
    adminMetric('Pass complete', analyticsRate(finished, total)))
  totals.append(element('summary', '', 'Level totals and completion'), metricsGrid)
  sources.append(totals)
  const grid = createUiSurface('div', 'data-grid', 'dense')
  const side = createUiSurface('div', 'data-side', 'dense')
  side.append(sources, cohortComparison(data))
  grid.append(milestones, side)
  root.append(counts, grid)
  if (metrics) {
    const status = element('p', 'admin-muted', 'Checking reward delivery…')
    root.append(status)
    void rewardHealth(status, metrics, current)
  }
  return root
}
