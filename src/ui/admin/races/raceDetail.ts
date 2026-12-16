import { button, createUiSurface, element } from '@/ui/dom'
import { receiptHeader } from './racePresentation'
import { adminMetric } from '../adminComponents'
import { appendStructuredValue } from '../technicalValue'
import type { ConfirmedRace, RaceDetail } from './raceEvidence'

type Field = readonly [string, string | number | boolean | undefined | null]
const REASONS = {
  'not-ghost-race': 'Not a ghost race', 'non-personal-or-unknown-origin': 'Non-personal or unknown ghost origin',
  'not-beaten': 'Personal target not beaten', 'already-mastered': 'Already mastered',
  awarded: 'Awarded', 'mastery-limit': 'Mastery storage limit reached',
} as const

export function raceDate(value: number | undefined): string {
  if (value === undefined) return 'Not recorded'
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : 'Not recorded'
}
const TIME_DECIMALS = 3
function seconds(value: number | undefined) { return value === undefined ? undefined : `${value.toFixed(TIME_DECIMALS)} s` }
function fields(rows: readonly Field[]): HTMLElement {
  const list = element('dl', 'admin-player-fields admin-race-fields')
  for (const [label, value] of rows) list.append(element('dt', '', label),
    element('dd', '', value === undefined || value === null ? 'Not recorded' : String(value)))
  return list
}
function section(title: string, rows: readonly Field[]) {
  const root = createUiSurface('section', 'admin-case admin-race-section', 'dense')
  root.append(element('h3', '', title), fields(rows))
  return root
}
function setupFields(race: ConfirmedRace) {
  return section('Race setup', [['Course key', race.course], ['Car', race.car], ['Mode', race.mode], ['Difficulty', race.difficulty],
    ['Receipt recorded (UTC)', raceDate(race.at)], ['Track name / revision / build', 'Not recorded'], ['Race ID', race.raceId]])
}

function summary(race: ConfirmedRace) {
  const finish = race.finish
  const root = element('div', 'admin-list')
  root.append(setupFields(race), section('Finish evidence · client-reported', [
    ['Player time', seconds(finish?.playerTime)], ['Competitive win', finish?.competitiveWin],
    ['Recovery-free', finish?.recoveryFree], ['Personal ghost beaten', finish?.ghostBeaten],
    ['Ghost origin', finish?.ghostOrigin], ['Ghost target', seconds(finish?.ghostTime)],
    ['Personal target', seconds(finish?.personalGhostTime)],
  ]))
  return root
}
function mastery(race: ConfirmedRace) {
  const finish = race.finish
  if (!finish) return section('Mastery decision', [['Reason', undefined]])
  const root = section('Mastery decision', [['Ghost mastery', REASONS[finish.ghostMastery]],
    ['Player time', seconds(finish.playerTime)], ['Ghost target', seconds(finish.ghostTime)],
    ['Personal target', seconds(finish.personalGhostTime)]])
  const labels = { win: 'Win', hard: 'Hard win', clean: 'Clean finish', ghost: 'Personal ghost', allCars: 'All cars' } as const
  const objectives = Object.entries(labels).map(([key, label]) => {
    const objective = key as keyof typeof labels
    const before = finish.masteryBefore[objective] ? 'Complete' : 'Incomplete'
    const after = finish.masteryAfter[objective] ? 'Complete' : 'Incomplete'
    return [label, `${before} → ${after}`] as const
  })
  root.append(fields(objectives))
  return root
}
function rewards(race: ConfirmedRace) {
  const root = element('div', 'admin-list')
  const b = race.breakdown
  root.append(section('XP receipt', [['XP granted', race.xp], ['Stars granted', race.newStars], ['Lifetime XP after receipt', race.totalXp],
    ['Finish', b?.finish], ['Win', b?.win], ['Hard win', b?.hardWin], ['Clean finish', b?.cleanFinish],
    ['Personal ghost', b?.beatPersonalGhost], ['Mastery stars', b?.masteryStars], ['Full mastery', b?.fullMastery],
    ['Hourly XP withheld', b?.hourlyWithheld]]), mastery(race))
  return root
}
function rawEvidence(race: RaceDetail) {
  // Only the decoded allowlist; no player lookup, raw progress, ticket, or arbitrary text.
  const root = createUiSurface('section', 'admin-case admin-race-section', 'dense')
  const disclosure = element('details')
  disclosure.append(element('summary', '', 'Sanitized evidence'))
  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open || disclosure.childElementCount > 1) return
    const content = element('div')
    appendStructuredValue(content, race, 0)
    disclosure.append(content)
  })
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const copy = button('Copy evidence', 'admin-race-copy', () => { void copyEvidence() }, 'tf-menu-action')
  async function copyEvidence(): Promise<void> {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ version: 1, ...race }, null, 2))
      status.textContent = 'Copied sanitized evidence.'
    } catch {
      status.textContent = 'Copy failed. Open sanitized evidence to inspect it.'
    }
  }
  root.append(copy, status, disclosure)
  return root
}
function decision(race: ConfirmedRace): HTMLElement {
  const root = createUiSurface('section', 'admin-race-decision', 'dense')
  const reason = race.finish?.ghostMastery
  root.append(element('p', 'admin-kicker', 'REWARD DECISION'),
    element('h3', '', reason && reason !== 'not-ghost-race' ? REASONS[reason] : 'Career rewards recorded'),
    element('p', 'admin-muted', `${race.xp} XP granted · ${race.newStars} new mastery stars. ${race.newStars === 0 ? 'No new star does not mean no XP.' : 'Recorded by the server.'}`))
  if (!race.finish) root.append(element('p', 'admin-muted', 'Older receipt: detailed reward reason not recorded.'))
  else if (race.mode === 'ghost') {
    const timing = element('div', 'admin-race-timings')
    timing.append(adminMetric('Player time', seconds(race.finish.playerTime) ?? 'Not recorded'),
      adminMetric('Ghost target', seconds(race.finish.ghostTime) ?? 'Not recorded'),
      adminMetric('Personal target', seconds(race.finish.personalGhostTime) ?? 'Not recorded'))
    root.append(timing)
  }
  return root
}

function confirmed(race: ConfirmedRace) {
  const root = element('div', 'admin-list')
  const metrics = element('div', 'admin-race-timings admin-race-awards')
  metrics.append(adminMetric('XP granted', race.xp), adminMetric('Stars granted', race.newStars),
    adminMetric('Personal ghost', race.finish ? (race.finish.ghostBeaten ? 'Beaten' : 'Not beaten') : 'Not recorded'))
  const tabs = createUiSurface('nav', 'admin-race-tabs')
  tabs.setAttribute('aria-label', 'Race evidence sections')
  const content = element('div', 'admin-list')
  const views = [
    ['Summary', () => summary(race)], ['Rewards', () => rewards(race)],
    ['Verification', () => section('Verification', [['Career receipt', 'Server committed'],
      ['Validation', 'Authorization and sanity checks; not replay verified'], ['Ranked, owned-track and Cup linkage', 'Not established']])],
    ['Timeline', () => section('Recorded observations', [['Receipt recorded (UTC)', raceDate(race.at)], ['Start / submission / reconciliation times', 'Not recorded']])],
    ['Raw evidence', () => rawEvidence(race)],
  ] as const
  const controls = views.map(([label], index) => button(label, `admin-race-tab-${index}`, () => show(index), 'tf-menu-action'))
  function show(index: number) {
    const view = views[index]
    if (!view) return
    for (const [i, control] of controls.entries()) control.setAttribute('aria-pressed', String(index === i))
    content.replaceChildren(view[1]())
  }
  tabs.append(...controls)
  root.append(receiptHeader(race), metrics, decision(race), tabs, content)
  show(0)
  return root
}
export function raceDetail(race: RaceDetail): HTMLElement {
  if (race.status === 'confirmed') return confirmed(race)
  if (race.status === 'not-recorded') return section('No retained receipt', [
    ['Evidence', 'Not recorded for this player. This does not establish failure or zero rewards.'],
  ])
  return section(race.status === 'authorization-expired' ? 'Authorization expired' : 'Authorization active', [
    ['Course', race.course], ['Car', race.car], ['Mode', race.mode], ['Difficulty', race.difficulty],
    ['Issued (UTC)', raceDate(race.issuedAt)], ['Expires (UTC)', raceDate(race.expiresAt)],
    ['Reward decision', 'No confirmed receipt for this authorization'],
  ])
}
