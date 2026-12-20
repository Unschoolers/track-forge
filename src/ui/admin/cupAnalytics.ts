import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import type { CupAnalyticsSummary } from '@/domain/race/cupAnalytics'
import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { adminTime } from './adminTime'
import { analyticsCount, analyticsObject } from './analyticsData'

function nullableCount(value: unknown) {
  return value === null ? null : analyticsCount(value)
}

function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new Error('Invalid Cup analytics response.')
  return value
}

function summary(value: unknown): CupAnalyticsSummary | null {
  if (value === null) return null
  const data = analyticsObject(value)
  if (!Array.isArray(data.rounds) || data.rounds.length < 1 || data.rounds.length > MAX_CUP_ROUNDS)
    throw new Error('Invalid Cup analytics rounds.')
  const rounds = data.rounds.map(item => {
    const round = analyticsObject(item)
    return { issued: analyticsCount(round.issued), verified: analyticsCount(round.verified),
      abandoned: analyticsCount(round.abandoned), unfinished: analyticsCount(round.unfinished) }
  })
  return {
    week: analyticsCount(data.week), startsAt: analyticsCount(data.startsAt), endsAt: analyticsCount(data.endsAt),
    frozen: bool(data.frozen), participants: analyticsCount(data.participants), finishers: analyticsCount(data.finishers),
    repeatPlayers: analyticsCount(data.repeatPlayers), completionIntents: analyticsCount(data.completionIntents),
    meanRaceMs: nullableCount(data.meanRaceMs), meanElapsedMs: nullableCount(data.meanElapsedMs),
    timedAttempts: analyticsCount(data.timedAttempts), rounds,
    meanRepeatElapsedMs: nullableCount(data.meanRepeatElapsedMs), repeatTimingPlayers: analyticsCount(data.repeatTimingPlayers),
  }
}

const MILLISECONDS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

function duration(ms: number | null) {
  if (ms === null) return 'Unavailable'
  const seconds = Math.round(ms / MILLISECONDS_PER_SECOND)
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m ${seconds % SECONDS_PER_MINUTE}s`
}

function roundTable(rounds: CupAnalyticsSummary['rounds']) {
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

function cupCard(title: string, data: CupAnalyticsSummary) {
  const card = createUiSurface('section', 'admin-case data-card', 'dense')
  const dates = element('div', 'admin-muted')
  dates.append(element('span', '', 'Opens'), adminTime(data.startsAt),
    element('span', '', 'Closes'), adminTime(data.endsAt), element('p', '', data.frozen ? 'Finalized' : 'Provisional'))
  const metrics = element('div', 'data-metrics')
  metrics.append(adminMetric('Official starters', data.participants), adminMetric('Official finishers', data.finishers),
    adminMetric('Players with repeat attempts', data.repeatPlayers), adminMetric('Completion reward intents', data.completionIntents),
    adminMetric('Mean verified race time', duration(data.meanRaceMs)), adminMetric('Mean start to final submission', duration(data.meanElapsedMs)),
    adminMetric('Mean first to last completed attempt', duration(data.meanRepeatElapsedMs)))
  const sample = element('p', 'admin-muted', `Start-to-finish time uses ${data.timedAttempts} latest completed attempts. First-to-last time uses ${data.repeatTimingPlayers} repeat finishers.`)
  card.append(element('h3', '', title), dates, metrics, sample, roundTable(data.rounds))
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
  const panel = createUiSurface('section', 'data-results', 'dense')
  const freshness = element('div', 'admin-muted')
  freshness.append(caughtUpAt === null ? 'Waiting for the first Cup analytics refresh.' : 'Updated ')
  if (caughtUpAt !== null) freshness.append(adminTime(caughtUpAt))
  panel.append(element('h2', '', 'Weekly Cup analytics'), freshness)
  if (limited) panel.append(element('p', 'data-warning', 'A Cup exceeded the reporting read budget. Its incomplete totals are withheld.'))
  if (returning !== null) panel.append(adminMetric('Returned from the previous Cup', returning))
  if (current) panel.append(cupCard('Current Cup', current))
  if (previous) panel.append(cupCard('Previous Cup', previous))
  if (!current && !previous) panel.append(element('p', 'admin-muted', 'No verified dedicated Cup data available.'))
  if (current || previous) panel.append(element('p', 'admin-muted',
    'Issued counts cover one session per attempt and round. Round exits cover issued rounds in the latest attempt. Unfinished rounds appear after finalization.'))
  return panel
}
