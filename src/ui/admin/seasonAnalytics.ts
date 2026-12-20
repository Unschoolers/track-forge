import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { breakdown } from './analyticsCharts'
import { decodeServiceObservations } from './operations/serviceObservations'
import { playerRecord, validCount } from './playerData'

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
  return { levels, total, cupLevels: data.cupLevels, dailyLevels: data.dailyLevels,
    cupDrivers: data.cupDrivers, synced: data.caughtUpAt }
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
  const { total, levels, dailyLevels, cupLevels, cupDrivers, synced } = decodeSeason(value)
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
  counts.append(adminMetric('Enrolled', total), adminMetric('Pass complete', total ? `${(100 * finished / total).toFixed(1)}%` : '—'),
    adminMetric('Daily levels', dailyLevels), adminMetric('Cup levels', cupLevels))
  const distribution = levels.flatMap((count, level) => count ? [{ label: `Level ${level}`, value: count }] : [])
  root.append(counts, element('p', 'admin-muted', `${finished} reached level ${FORGE_PASS.levels}. ${cupDrivers} earned a Cup level.`),
    breakdown('Players by level', distribution, 'given'))
  if (metrics) {
    const status = element('p', 'admin-muted', 'Checking reward delivery…')
    root.append(status)
    void rewardHealth(status, metrics, current)
  }
  return root
}
