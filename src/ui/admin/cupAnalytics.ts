import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { adminTime } from './adminTime'
import { analyticsCount, analyticsObject } from './analyticsData'
import { analyticsAverage, analyticsDuration, analyticsRate, HOURLY_REPORT_STALE_MS } from './analyticsInsights'
import { comparisonChart } from './analyticsCharts'

function nullableCount(value: unknown) {
  return value === null ? null : analyticsCount(value)
}

function optionalCount(value: unknown) {
  return value === undefined ? null : analyticsCount(value)
}

function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new Error('Invalid Cup analytics response.')
  return value
}

function summary(value: unknown) {
  if (value === null) return null
  const data = analyticsObject(value)
  if (!Array.isArray(data.rounds) || data.rounds.length < 1 || data.rounds.length > MAX_CUP_ROUNDS)
    throw new Error('Invalid Cup analytics rounds.')
  const rounds = data.rounds.map(item => {
    const round = analyticsObject(item)
    return { issued: analyticsCount(round.issued), verified: analyticsCount(round.verified),
      abandoned: analyticsCount(round.abandoned), unfinished: analyticsCount(round.unfinished) }
  })
  const snapshot = {
    week: analyticsCount(data.week), startsAt: analyticsCount(data.startsAt), endsAt: analyticsCount(data.endsAt),
    frozen: bool(data.frozen), participants: analyticsCount(data.participants), finishers: analyticsCount(data.finishers),
    repeatPlayers: analyticsCount(data.repeatPlayers), completionIntents: analyticsCount(data.completionIntents),
    startedRuns: optionalCount(data.startedRuns), completedRuns: optionalCount(data.completedRuns),
    meanRaceMs: nullableCount(data.meanRaceMs), meanElapsedMs: nullableCount(data.meanElapsedMs),
    timedAttempts: analyticsCount(data.timedAttempts), rounds,
    meanRepeatElapsedMs: nullableCount(data.meanRepeatElapsedMs), repeatTimingPlayers: analyticsCount(data.repeatTimingPlayers),
  }
  validateRates(snapshot)
  return snapshot
}

function validateRates(data: Summary) {
  const { finishers, participants, repeatPlayers, startedRuns, completedRuns } = data
  if (finishers > participants || repeatPlayers > participants || (startedRuns === null) !== (completedRuns === null))
    throw new Error('Invalid Cup analytics totals.')
  if (startedRuns !== null && completedRuns !== null && (completedRuns > startedRuns || completedRuns < finishers || startedRuns < participants))
    throw new Error('Invalid Cup run totals.')
  if (data.rounds.some(row => row.verified + row.abandoned + row.unfinished > row.issued))
    throw new Error('Invalid Cup round totals.')
}

type Summary = NonNullable<ReturnType<typeof summary>>

function details(title: string) {
  const group = element('details', 'data-cup-details')
  group.append(element('summary', '', title))
  return group
}

function roundTable(rounds: Summary['rounds']) {
  const table = element('table', 'data-cup-rounds')
  table.append(element('caption', '', 'Round sessions and outcomes'))
  const header = element('tr')
  for (const title of ['Round', 'Issued', 'Verified', 'Quit', 'Unfinished']) {
    const cell = element('th', '', title)
    cell.scope = 'col'
    header.append(cell)
  }
  const head = element('thead')
  head.append(header)
  const body = element('tbody')
  rounds.forEach((round, index) => {
    const row = element('tr')
    const title = element('th', '', String(index + 1))
    title.scope = 'row'
    row.append(title, ...[round.issued, round.verified, round.abandoned, round.unfinished]
      .map(count => element('td', '', String(count))))
    body.append(row)
  })
  table.append(head, body)
  return table
}

function difference(current: number, previous: number, unit = '') {
  const delta = current - previous
  return `${delta > 0 ? '+' : ''}${Number(delta.toFixed(1))}${unit}`
}

function compareCount(label: string, value: number, previous: number | null) {
  const metric = adminMetric(label, value)
  if (previous !== null) metric.append(element('small', 'data-cup-change', `${difference(value, previous)} vs ${previous} previous`))
  return metric
}

function rateComparison(label: string, value: number, total: number, previous: number | null, previousTotal: number) {
  if (previous === null || !total || !previousTotal) return null
  const change = difference(value / total * 100, previous / previousTotal * 100, ' pp')
  return `${label} · ${change} vs ${analyticsRate(previous, previousTotal)} previous`
}

function playerRates(data: Summary, previous: Summary | null) {
  const rows = [
    { label: 'Finisher rate', value: data.finishers, total: data.participants },
    { label: 'Repeat starter rate', value: data.repeatPlayers, total: data.participants, color: '#83bafa' },
  ]
  if (data.startedRuns !== null && data.completedRuns !== null)
    rows.push({ label: 'Run completion rate', value: data.completedRuns, total: data.startedRuns, color: '#8ce0bb' })
  const chart = comparisonChart('Participation rates', rows)
  const changes = [
    rateComparison('Finisher rate', data.finishers, data.participants, previous?.finishers ?? null, previous?.participants ?? 0),
    rateComparison('Repeat starter rate', data.repeatPlayers, data.participants, previous?.repeatPlayers ?? null, previous?.participants ?? 0),
    data.completedRuns !== null && data.startedRuns !== null && previous?.completedRuns != null && previous.startedRuns !== null
      ? rateComparison('Run completion rate', data.completedRuns, data.startedRuns, previous.completedRuns, previous.startedRuns) : null,
  ]
  for (const change of changes) if (change) chart.append(element('small', 'data-cup-change', change))
  return chart
}

function roundInsights(data: Summary) {
  const group = createUiSurface('section', 'data-cup-round-insights', 'dense')
  group.append(element('h4', '', 'Round outcomes'))
  const exits = data.rounds.map(round => round.abandoned + round.unfinished)
  const most = Math.max(...exits)
  const index = exits.indexOf(most)
  const peak = data.rounds[index]
  if (most && peak) {
    group.append(element('p', 'admin-muted', `Most recorded exits · Round ${index + 1}: ${peak.abandoned} quit, ${peak.unfinished} unfinished.`))
  } else {
    group.append(element('p', 'admin-muted', 'No recorded quits or unfinished rounds.'))
  }
  group.append(comparisonChart('Verified by round', data.rounds.map((round, index) =>
    ({ label: `Round ${index + 1}`, value: round.verified, total: round.issued }))))
  const outcomes = data.rounds.reduce((total, round) => ({
    quit: total.quit + round.abandoned, unfinished: total.unfinished + round.unfinished,
    unclassified: total.unclassified + Math.max(0, round.issued - round.verified - round.abandoned - round.unfinished),
  }), { quit: 0, unfinished: 0, unclassified: 0 })
  group.append(element('p', 'admin-muted',
    `Round sessions · ${outcomes.quit} quit · ${outcomes.unfinished} unfinished · ${outcomes.unclassified} unclassified.`),
  element('p', 'admin-muted', 'Unclassified can include pending or withdrawn sessions. Exit counts cover the latest attempt only.'))
  const table = details('Round counts')
  table.append(roundTable(data.rounds))
  group.append(table)
  return group
}

function timingDetails(data: Summary) {
  const group = details('Timing and Cup dates')
  const dates = element('div', 'admin-muted')
  dates.append(element('span', '', 'Opens'), adminTime(data.startsAt), element('span', '', 'Closes'), adminTime(data.endsAt))
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  metrics.append(adminMetric('Mean verified race time', analyticsDuration(data.meanRaceMs)),
    adminMetric('Mean start to final submission', analyticsDuration(data.meanElapsedMs)),
    adminMetric('Elapsed-time samples', data.timedAttempts),
    adminMetric('Mean first to last completed attempt', analyticsDuration(data.meanRepeatElapsedMs)))
  group.append(dates, metrics, element('p', 'admin-muted', `Elapsed time uses latest completed attempts. First-to-last time uses ${data.repeatTimingPlayers} repeat finishers.`))
  return group
}

function cupCard(data: Summary, previous: Summary | null, returning: number | null) {
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  const baseline = previous?.frozen ? previous : null
  card.append(element('h3', '', 'Current Cup'), element('p', 'admin-muted', data.frozen ? 'Finalized' : 'Provisional · current totals may grow.'))
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  metrics.append(compareCount('Official starters', data.participants, baseline?.participants ?? null),
    compareCount('Official finishers', data.finishers, baseline?.finishers ?? null))
  card.append(metrics, playerRates(data, baseline))
  if (returning !== null && previous) {
    const retention = createUiSurface('div', 'data-metrics', 'dense')
    retention.append(adminMetric('Returned from the previous Cup', returning),
      adminMetric('Starters absent from previous Cup', data.participants - returning))
    card.append(element('h4', '', 'Returning starters'), retention,
      comparisonChart('Return from previous Cup', [{ label: 'Previous starter return rate', value: returning, total: previous.participants }]))
  }
  const runDetails = details('Run totals and reward eligibility')
  const runs = createUiSurface('div', 'data-metrics', 'dense')
  runs.append(compareCount('Players with repeat attempts', data.repeatPlayers, baseline?.repeatPlayers ?? null),
    compareCount('Completion reward intents', data.completionIntents, baseline?.completionIntents ?? null))
  if (data.startedRuns !== null && data.completedRuns !== null) {
    runs.append(adminMetric('Started runs', data.startedRuns), adminMetric('Completed runs', data.completedRuns))
    card.append(element('p', 'admin-muted', `Attempts per starter · ${analyticsAverage(data.startedRuns, data.participants)}`))
  }
  runDetails.append(runs)
  card.append(roundInsights(data), runDetails, timingDetails(data))
  return card
}

function previousCard(data: Summary, showMetrics: boolean) {
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  card.append(element('h3', '', 'Previous Cup'), element('p', 'admin-muted', data.frozen ? 'Finalized' : 'Provisional'))
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  metrics.append(adminMetric('Official starters', data.participants), adminMetric('Official finishers', data.finishers),
    adminMetric('Finisher rate', analyticsRate(data.finishers, data.participants)),
    adminMetric('Repeat starter rate', analyticsRate(data.repeatPlayers, data.participants)))
  const group = details('Previous Cup details')
  const totals = createUiSurface('div', 'data-metrics', 'dense')
  totals.append(adminMetric('Players with repeat attempts', data.repeatPlayers), adminMetric('Completion reward intents', data.completionIntents))
  if (data.startedRuns !== null && data.completedRuns !== null)
    totals.append(adminMetric('Started runs', data.startedRuns), adminMetric('Completed runs', data.completedRuns))
  group.append(totals, timingDetails(data), roundInsights(data))
  if (showMetrics) card.append(metrics)
  else group.prepend(metrics)
  card.append(group)
  return card
}

export function renderCupAnalytics(value: unknown) {
  const data = analyticsObject(value)
  if (data.report !== 'cup') throw new Error('Invalid Cup analytics response.')
  const current = summary(data.current)
  const previous = summary(data.previous)
  const caughtUpAt = nullableCount(data.caughtUpAt)
  const returning = nullableCount(data.returningPlayers)
  const limited = bool(data.limited)
  if (returning !== null && (!current || !previous || returning > Math.min(current.participants, previous.participants)))
    throw new Error('Invalid Cup return count.')
  const panel = createUiSurface('section', 'data-results', 'dense')
  const freshness = caughtUpAt === null ? 'Waiting for the first Cup analytics refresh.'
    : `Last sync · ${new Date(caughtUpAt).toLocaleString()}`
  const delayed = caughtUpAt !== null && Date.now() - caughtUpAt > HOURLY_REPORT_STALE_MS
  panel.append(element('p', delayed ? 'data-warning' : 'admin-muted', delayed ? `Delayed · ${freshness}` : freshness))
  if (limited) panel.append(element('p', 'data-warning', 'A Cup exceeded the reporting read budget. Its incomplete totals are withheld.'))
  if (current) panel.append(cupCard(current, previous, returning))
  if (previous) panel.append(previousCard(previous, !current || !previous.frozen))
  if (!current && !previous) panel.append(element('p', 'admin-muted', 'No verified dedicated Cup data available.'))
  return panel
}
