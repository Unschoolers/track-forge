import { playerQuestData } from './playerQuestData'
import { QUEST_BONUS_TARGET, QUEST_OBJECTIVES, QUEST_RULES, QUEST_REWARDS, type QuestObjective, type QuestPeriod } from '@/domain/progression/quests'
import { adminStatus } from './adminComponents'
import { playerRecord, validCount } from './playerData'
import { createUiSurface, element } from '@/ui/dom'
import './playerQuestActivity.css'

const DAY_MS = 86_400_000
const WEEK_DAYS = 7
const PERIODS = ['daily', 'weekly'] as const

function periodDate(value: unknown, period: QuestPeriod): string {
  if (!validCount(value)) return 'Period date not recorded'
  const start = new Date(value * DAY_MS)
  const end = new Date((value + (period === 'weekly' ? WEEK_DAYS - 1 : 0)) * DAY_MS)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 'Invalid period date'
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
  const label = period === 'daily' ? formatter.format(start) : `${formatter.format(start)} – ${formatter.format(end)}`
  return `${label} · UTC`
}

function objectiveStatus(count: unknown, target: number, claimed: boolean | undefined): HTMLElement {
  if (!validCount(count)) return adminStatus('Count not recorded', 'neutral')
  if (count > target) return adminStatus('Check stored count', 'attention')
  if (claimed === undefined) return adminStatus('Claim status unknown', 'neutral')
  if (claimed) return count === target ? adminStatus('Claimed', 'healthy') : adminStatus('Check claim', 'attention')
  if (count === target) return adminStatus('Earned · unclaimed', 'attention')
  return adminStatus(count === 0 ? 'Not started' : 'In progress', 'neutral')
}

function objectiveRow(kind: QuestObjective, period: QuestPeriod, count: unknown, claimed: boolean | undefined): HTMLElement {
  const target = QUEST_RULES[kind][period].target
  const label = QUEST_RULES[kind].label
  const row = element('div', 'admin-player-quest-row')
  row.dataset.objective = kind
  if (count === 0 && claimed === false) row.dataset.inactive = 'true'
  const labels = element('div', 'admin-quest-objective-heading')
  labels.append(element('span', '', label), element('strong', '', validCount(count) ? `${count} / ${target}` : `— / ${target}`))
  row.append(labels)
  if (validCount(count)) {
    const meter = element('progress')
    meter.max = target
    meter.value = Math.min(count, target)
    meter.setAttribute('aria-label', `${label} ${period} progress`)
    row.append(meter)
  }
  row.append(objectiveStatus(count, target, claimed))
  return row
}

function claimsSummary(claimed: readonly unknown[] | undefined, complete: number, known: boolean): string {
  if (!claimed) return 'Reward claims not recorded'
  const rewards = QUEST_REWARDS.filter(reward => claimed.includes(reward)).length
  const bonus = claimed.includes('bonus') ? 'claimed' : 'not claimed'
  if (known && complete >= QUEST_BONUS_TARGET && !claimed.includes('bonus')) return `${rewards} rewards claimed · Bonus earned, unclaimed`
  return `${rewards} rewards claimed · Bonus ${bonus}`
}

function questPeriod(value: unknown, period: QuestPeriod): HTMLElement {
  const card = createUiSurface('article', 'admin-player-quest-period admin-case', 'dense')
  const heading = element('div', 'admin-quest-period-heading')
  const label = element('div')
  label.append(element('h4', '', period === 'daily' ? 'Daily quests' : 'Weekly quests'))
  const data = playerRecord(value)
  label.append(element('p', 'admin-muted', periodDate(data?.id, period)))
  heading.append(label)
  card.append(heading)
  const { counts, claimed } = playerQuestData(data, period)
  if (!counts) {
    card.append(element('p', 'admin-muted', 'Quest counts not recorded'))
    return card
  }
  const complete = QUEST_OBJECTIVES.filter(kind => counts[kind] === QUEST_RULES[kind][period].target).length
  const known = QUEST_OBJECTIVES.every(kind => validCount(counts[kind]) && counts[kind] <= QUEST_RULES[kind][period].target)
  const score = element('strong', 'admin-quest-score', known ? `${complete}/${QUEST_OBJECTIVES.length}` : `${complete}/?`)
  score.setAttribute('aria-label', known ? `${complete} of ${QUEST_OBJECTIVES.length} objectives complete` : `${complete} confirmed; some counts unavailable or invalid`)
  heading.append(score)
  const rows = element('div', 'admin-quest-objectives')
  for (const kind of QUEST_OBJECTIVES) rows.append(objectiveRow(kind, period, counts[kind], claimed?.includes(kind)))
  const inactive = rows.querySelectorAll('[data-inactive]').length
  const empty = element('p', 'admin-technical-empty', inactive === QUEST_OBJECTIVES.length ? 'No activity recorded' : `${inactive} inactive objectives hidden`)
  empty.dataset.inactiveSummary = 'true'
  empty.hidden = inactive === 0
  const footer = element('p', 'admin-muted admin-quest-claims', claimsSummary(claimed, complete, known))
  card.append(rows, empty, footer)
  return card
}

/** Shared read-only quest presentation; the diagnostic filter never rebuilds rows. */
export function playerQuestActivity(quests: unknown, hideInactive = false): HTMLElement {
  const root = createUiSurface('section', 'admin-player-quest-activity', 'dense')
  root.append(element('h3', '', 'Quest activity'))
  const grid = element('div', 'admin-player-quest-grid')
  const data = playerRecord(quests)
  for (const period of PERIODS) grid.append(questPeriod(data?.[period], period))
  root.append(grid)
  setInactiveQuestsVisible(root, !hideInactive)
  return root
}

export function setInactiveQuestsVisible(root: HTMLElement, visible: boolean): void {
  for (const row of root.querySelectorAll<HTMLElement>('[data-inactive]')) row.hidden = !visible
  for (const summary of root.querySelectorAll<HTMLElement>('[data-inactive-summary]')) {
    const card = summary.closest('.admin-player-quest-period')
    summary.hidden = visible || !card?.querySelector('[data-inactive]')
  }
}
