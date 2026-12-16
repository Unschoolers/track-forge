import { QUEST_KINDS, QUEST_RULES, type QuestPeriod } from '@/domain/progression/quests'
import { button, createUiSurface, element } from '@/ui/dom'
import { appendStructuredValue } from './technicalValue'
import { createTechnicalExport, isCount, technicalRecord } from './playerTechnicalExport'
import './playerTechnicalDetails.css'

type Data = Record<string, unknown>
const PERIODS = ['daily', 'weekly'] as const
const COSMETICS = [
  ['paintGarage', 'Paint garage'], ['ownedOutfits', 'Owned outfits'],
  ['equippedOutfits', 'Equipped outfits'], ['vintageSkin', 'Vintage skin'], ['racerCards', 'Racer cards'],
] as const
const PROGRESSION = [['seasonalProgress', 'Seasonal progress'], ['driverProgress', 'Driver progress']] as const

function emptyCollection(value: unknown): boolean {
  const record = technicalRecord(value)
  return Array.isArray(value) ? value.length === 0 : record !== undefined && Object.keys(record).length === 0
}

function field(list: HTMLElement, label: string, value: string): void {
  list.append(element('dt', '', label), element('dd', '', value))
}

function displayCount(value: unknown): string {
  return isCount(value) ? String(value) : 'Not recorded'
}

function questIsEmpty(data: Data): boolean {
  const counts = technicalRecord(data.counts)
  return QUEST_KINDS.every(kind => counts?.[kind] === 0) &&
    Array.isArray(data.builtTracks) && data.builtTracks.length === 0 &&
    Array.isArray(data.claimed) && data.claimed.length === 0
}

function questCounters(data: Data, showEmpty: boolean): HTMLElement {
  const list = element('dl', 'admin-player-fields admin-technical-counters')
  const counts = technicalRecord(data.counts)
  for (const kind of QUEST_KINDS) {
    const count = counts?.[kind]
    if (count !== 0 || showEmpty) field(list, QUEST_RULES[kind].label, displayCount(count))
  }
  field(list, 'Built tracks', Array.isArray(data.builtTracks) ? String(data.builtTracks.length) : 'Not recorded')
  field(list, 'Rewards claimed', Array.isArray(data.claimed) ? String(data.claimed.length) : 'Not recorded')
  return list
}

function storedFields(label: string, value: unknown): HTMLDetailsElement {
  const disclosure = element('details', 'admin-technical-nested')
  disclosure.append(element('summary', '', label))
  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open || disclosure.childElementCount > 1) return
    const content = element('div', 'admin-technical-nested-body')
    if (value === undefined || value === null) content.append(element('p', 'admin-muted', 'Not recorded'))
    else appendStructuredValue(content, value, 0)
    disclosure.append(content)
  })
  return disclosure
}

function questPeriod(period: QuestPeriod, value: unknown, showEmpty: boolean): HTMLElement {
  const card = createUiSurface('article', 'admin-case admin-technical-quest', 'dense')
  card.append(element('h4', '', period === 'daily' ? 'Daily' : 'Weekly'))
  const data = technicalRecord(value)
  if (!data) {
    card.append(element('p', 'admin-muted', 'Not recorded'))
    return card
  }
  card.append(element('p', 'admin-muted', `Period ID · ${displayCount(data.id)}`))
  if (questIsEmpty(data) && !showEmpty) card.append(element('p', 'admin-technical-empty', 'No activity recorded'))
  else card.append(questCounters(data, showEmpty))
  card.append(storedFields('Show counters and stored fields', data))
  return card
}

function group(title: string, entries: readonly (readonly [string, string])[], progress: Data, showEmpty: boolean): HTMLElement {
  const section = createUiSurface('section', 'admin-technical-group', 'dense')
  section.append(element('h3', '', title))
  const rows = element('div', 'admin-technical-collection')
  const missing: string[] = []
  let empty = 0
  for (const [key, label] of entries) {
    const value = progress[key]
    if (!showEmpty && (value === undefined || value === null)) { missing.push(label); continue }
    if (!showEmpty && emptyCollection(value)) { empty++; continue }
    rows.append(storedFields(label, value))
  }
  if (empty > 0) rows.append(element('p', 'admin-muted', `${empty} empty collections hidden`))
  if (missing.length) rows.append(element('p', 'admin-muted', `Not recorded: ${missing.join(', ')}`))
  section.append(rows)
  return section
}

function renderGroups(content: HTMLElement, progress: Data, showEmpty: boolean): void {
  const section = createUiSurface('section', 'admin-technical-group', 'dense')
  section.append(element('h3', '', 'Quest progress'))
  const quests = technicalRecord(progress.quests)
  const grid = element('div', 'admin-technical-quest-grid')
  for (const period of PERIODS) grid.append(questPeriod(period, quests?.[period], showEmpty))
  section.append(grid)
  content.replaceChildren(section, group('Cosmetics', COSMETICS, progress, showEmpty),
    group('Driver & seasonal', PROGRESSION, progress, showEmpty))
}

function rawDisclosure(progress: Data): HTMLElement {
  const raw = element('details', 'admin-technical-nested')
  raw.append(element('summary', '', 'Raw technical payload (sanitized)'))
  raw.addEventListener('toggle', () => {
    if (!raw.open || raw.childElementCount > 1) return
    raw.append(element('p', 'admin-muted', 'Diagnostic projection only. Identifiers, private strings, tickets and unlisted fields are omitted.'),
      element('pre', 'admin-technical-raw', createTechnicalExport(progress)))
  })
  return raw
}

export function playerTechnicalDetails(progress: Data): HTMLElement {
  const root = element('details', 'admin-record admin-technical')
  root.append(element('summary', '', 'Technical details'))
  const controls = element('div', 'admin-technical-controls')
  const label = element('label', 'admin-technical-toggle')
  const toggle = element('input')
  toggle.type = 'checkbox'
  label.append(toggle, element('span', '', 'Show empty fields'))
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const copy = button('Copy diagnostic data', 'admin-player-copy-technical', () => {
    void copyTechnical(progress, status)
  }, 'tf-menu-action')
  controls.append(label, copy)
  const content = element('div', 'admin-technical-content')
  toggle.addEventListener('change', () => renderGroups(content, progress, toggle.checked))
  renderGroups(content, progress, false)
  root.append(controls, status, content, rawDisclosure(progress))
  return root
}

async function copyTechnical(progress: Data, status: HTMLElement): Promise<void> {
  try {
    if (!navigator.clipboard) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(createTechnicalExport(progress))
    status.textContent = 'Diagnostic data copied.'
  } catch {
    status.textContent = 'Could not copy diagnostic data. Open the sanitized payload to select it manually.'
  }
}
