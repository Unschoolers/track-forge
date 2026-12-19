import { CAR_IDS } from '@/domain/carId'
import { decodeDriverProgress, masteryStars } from '@/domain/progression/driverXp'
import { canonicalOwnedOutfits, isCollectibleOutfit } from '@/domain/progression/outfits'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminIcon } from './adminIcons'
import { adminMetric } from './adminComponents'
import { readCarPaint } from './playerGarage'
import { playerQuestActivity, setInactiveQuestsVisible } from './playerQuestActivity'
import { appendStructuredValue } from './technicalValue'
import { createTechnicalExport } from './playerTechnicalExport'
import { playerRecord, type AdminPlayerData as Data } from './playerData'
import './playerTechnicalDetails.css'

function metricStrip(progress: Data): HTMLElement {
  const driver = decodeDriverProgress(progress.driverProgress)
  const mastery = driver ? Object.values(driver.mastery) : undefined
  const strip = createUiSurface('section', 'admin-diagnostics-metrics', 'dense')
  strip.append(adminMetric('Lifetime XP', driver?.totalXp.toLocaleString() ?? '—'),
    adminMetric('Mastery stars', mastery?.reduce((sum, track) => sum + masteryStars(track), 0) ?? '—'),
    adminMetric('Tracks with mastery', mastery?.length ?? '—'))
  strip.setAttribute('aria-label', driver ? 'Driver progression summary' : 'Driver progression not recorded or invalid')
  return strip
}

function quantity(count: number, singular: string, plural = `${singular}s`): string {
  return count === 0 ? 'None' : `${count.toLocaleString()} ${count === 1 ? singular : plural}`
}

function paintSummary(value: unknown): string {
  const garage = playerRecord(value)
  if (!garage) return 'Not recorded'
  const cars = CAR_IDS.filter(car => Object.hasOwn(garage, car))
  const paints = cars.map(car => readCarPaint(garage[car]))
  if (paints.some(paint => !paint)) return 'Check stored data'
  return quantity(paints.reduce((sum, paint) => sum + (paint?.owned.length ?? 0), 0), 'finish', 'finishes')
}

function outfitSummary(value: unknown): string {
  if (!Array.isArray(value)) return 'Not recorded'
  if (!value.every(isCollectibleOutfit)) return 'Check stored data'
  return quantity(canonicalOwnedOutfits(value).length, 'outfit')
}

function arraySummary(value: unknown, noun: string): string {
  return Array.isArray(value) ? quantity(value.length, noun) : 'Not recorded'
}

interface CollectionRow {
  readonly label: string
  readonly icon: string
  readonly value: unknown
  readonly description: string
}

function storedFields(row: CollectionRow): HTMLDetailsElement {
  const disclosure = element('details', 'admin-technical-nested')
  disclosure.dataset.detail = row.label
  const summary = element('summary', 'admin-diagnostic-row')
  const glyph = element('span', 'admin-diagnostic-icon')
  glyph.append(adminIcon(row.icon))
  summary.append(glyph, element('span', 'admin-diagnostic-label', row.label), element('span', 'admin-diagnostic-value', row.description))
  disclosure.append(summary)
  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open || disclosure.childElementCount > 1) return
    const content = element('div', 'admin-technical-nested-body')
    if (row.value === undefined || row.value === null) content.append(element('p', 'admin-muted', 'Not recorded'))
    else appendStructuredValue(content, row.value, 0)
    disclosure.append(content)
  })
  return disclosure
}

function skinDescription(value: unknown): string {
  if (value === 'owned') return 'Owned'
  if (value === 'equipped') return 'Equipped'
  if (value === null) return 'None'
  return value === undefined ? 'Not recorded' : 'Check stored data'
}

function collectionRows(progress: Data): CollectionRow[] {
  const equipped = playerRecord(progress.equippedOutfits)
  const vintage = progress.vintageSkin
  return [
    { label: 'Paint garage', icon: 'paint', value: progress.paintGarage, description: paintSummary(progress.paintGarage) },
    { label: 'Owned outfits', icon: 'outfits', value: progress.ownedOutfits, description: outfitSummary(progress.ownedOutfits) },
    { label: 'Equipped outfits', icon: 'outfits', value: equipped, description: equipped ? quantity(Object.keys(equipped).length, 'selection') : 'Not recorded' },
    { label: 'Racer cards', icon: 'cards', value: progress.racerCards, description: arraySummary(progress.racerCards, 'card') },
    { label: 'Vintage skin', icon: 'skin', value: vintage, description: skinDescription(vintage) },
    { label: 'Monster Truck skin', icon: 'skin', value: progress.monsterTruckSkin, description: skinDescription(progress.monsterTruckSkin) },
    { label: 'Sleigh skin', icon: 'skin', value: progress.sleighSkin, description: skinDescription(progress.sleighSkin) },
    { label: 'Seasonal progress', icon: 'cups', value: progress.seasonalProgress, description: arraySummary(progress.seasonalProgress, 'event') },
  ]
}

function collection(progress: Data): HTMLElement {
  const section = createUiSurface('section', 'admin-technical-group', 'dense')
  section.append(element('h3', '', 'Collection diagnostics'))
  const rows = createUiSurface('div', 'admin-technical-collection admin-case', 'dense')
  for (const row of collectionRows(progress)) rows.append(storedFields(row))
  section.append(rows)
  return section
}

function reportDisclosure(progress: Data): HTMLElement {
  const raw = element('details', 'admin-technical-nested')
  raw.append(element('summary', '', 'Sanitized diagnostic report (JSON)'))
  raw.addEventListener('toggle', () => {
    if (!raw.open || raw.childElementCount > 1) return
    raw.append(element('p', 'admin-muted', 'Summary only. Identifiers, private strings, tickets and unlisted fields are omitted.'),
      element('pre', 'admin-technical-raw', createTechnicalExport(progress)))
  })
  return raw
}

function advanced(progress: Data): HTMLElement {
  const section = element('details', 'admin-technical-advanced')
  section.append(element('summary', '', 'Advanced diagnostics'))
  const quests = playerRecord(progress.quests)
  const rows: CollectionRow[] = [
    { label: 'Daily quest stored fields', icon: 'history', value: quests?.daily, description: 'Stored data' },
    { label: 'Weekly quest stored fields', icon: 'history', value: quests?.weekly, description: 'Stored data' },
    { label: 'Driver progress', icon: 'analytics', value: progress.driverProgress, description: 'Stored data' },
  ]
  for (const row of rows) section.append(storedFields(row))
  section.append(reportDisclosure(progress))
  return section
}

function questFilter(quests: HTMLElement): HTMLElement {
  const label = element('label', 'admin-technical-toggle')
  const toggle = element('input')
  toggle.type = 'checkbox'
  toggle.addEventListener('change', () => setInactiveQuestsVisible(quests, toggle.checked))
  label.append(toggle, element('span', '', 'Show inactive objectives'))
  return label
}

function copyAction(progress: Data): HTMLElement {
  const actions = element('div', 'admin-technical-actions')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const copy = button('Copy diagnostic report', 'admin-player-copy-technical', () => {
    void copyTechnical(progress, status)
  }, 'tf-menu-action')
  copy.prepend(adminIcon('copy'))
  actions.append(copy, status)
  return actions
}

export function playerTechnicalDetails(progress: Data): HTMLElement {
  const root = createUiSurface('section', 'admin-technical', 'dense')
  root.setAttribute('aria-label', 'Player diagnostics')
  const heading = element('div', 'admin-diagnostic-heading')
  heading.append(element('p', 'admin-kicker', 'DRIVER RECORD'), element('h2', '', 'Diagnostics'),
    element('p', 'admin-muted', 'Recorded player progress · Read only'))
  const quests = playerQuestActivity(progress.quests, true)
  quests.querySelector('h3')?.after(questFilter(quests))
  root.append(heading, metricStrip(progress), quests, collection(progress), advanced(progress), copyAction(progress))
  return root
}

async function copyTechnical(progress: Data, status: HTMLElement): Promise<void> {
  try {
    if (!navigator.clipboard) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(createTechnicalExport(progress))
    status.textContent = 'Diagnostic data copied.'
  } catch {
    status.textContent = 'Could not copy diagnostic data. Open the sanitized report to select it manually.'
  }
}
