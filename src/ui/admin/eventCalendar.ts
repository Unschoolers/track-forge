import { adminIcon } from './adminIcons'
import { decodeArcadeStudio } from '@/domain/playground/arcadeWire'
import { decodeSeasonRecord, winterSeason } from '@/domain/progression/seasonDefinition'
import { decodeShopConfigWorkspace, type ShopListing } from '@/domain/progression/shopOffers'
import { decodeAdminCupCalendar, type AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { shopDisplayName } from '@/ui/components/shopPreview'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { GAMES } from '@/ui/playground/catalog'
import { adminField, adminStatus } from './adminComponents'
import { decodePushNotificationOverview } from './pushNotificationData'
import { pushEventLabels } from './pushNotificationFields'
import './eventCalendar.css'

const RECENT_DAYS = 30
const DAY_MS = 86_400_000
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

interface Milestone {
  readonly at: number
  readonly title: string
  readonly label: string
  readonly state: string
  readonly attention?: boolean
}

function milestones(title: string, window: { startsAt: number; endsAt: number }, labels: readonly [string, string], state: string, attention = false): Milestone[] {
  return [
    { title, at: window.startsAt, label: labels[0], state, attention },
    { title, at: window.endsAt, label: labels[1], state, attention },
  ]
}

function cupMilestones({ configuration, admission }: AdminCupCalendarSlot): Milestone[] {
  const window = configuration.effectiveWindow ?? configuration.snapshot
  const forecast = admission === 'automatic' || admission === 'unpublished'
  const state = forecast ? 'Forecast' : admission === 'closed' ? 'Closed' : 'Published'
  return milestones(cupDisplayTitle(configuration), window, ['Cup opens', 'Cup closes'], state, forecast)
}

function readCups(value: unknown): Milestone[] {
  const calendar = decodeAdminCupCalendar(value)
  if (!calendar) throw new Error('Invalid Cup calendar.')
  return [...(calendar.previousSlot ? [calendar.previousSlot] : []), ...calendar.slots].flatMap(cupMilestones)
}

function readSeasons(value: unknown): Milestone[] {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) throw new Error('Invalid season library.')
  const seasons = [winterSeason]
  for (const item of value.items) {
    const season = decodeSeasonRecord(item)
    if (!season) throw new Error('Invalid season record.')
    if (season.state === 'published') seasons.push(season.definition)
  }
  return seasons.flatMap(season => milestones(season.title, season, ['Season opens', 'Season closes'], 'Published'))
}

function listingMilestones(listing: ShopListing): Milestone[] {
  if (!listing.published) return []
  const title = shopDisplayName(listing)
  const { window, discount } = listing
  const events = window ? milestones(title, window, ['Listing opens', 'Listing closes'], 'Published') : []
  if (discount) {
    const startsAt = Math.max(discount.startsAt, window?.startsAt ?? discount.startsAt)
    const endsAt = Math.min(discount.endsAt, window?.endsAt ?? discount.endsAt)
    if (startsAt < endsAt) events.push(...milestones(title, { startsAt, endsAt }, ['Sale starts', 'Sale ends'], 'Published'))
  }
  return events
}

function readShop(value: unknown): Milestone[] {
  const workspace = decodeShopConfigWorkspace(value)
  if (!workspace) throw new Error('Invalid Shop workspace.')
  return workspace.config.listings.flatMap(listingMilestones)
}

const deliveryStates = {
  pending: 'Pending', processing: 'Processing', sent: 'Submitted to provider',
  failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped',
} as const

function readPush(value: unknown): Milestone[] {
  const { recent } = decodePushNotificationOverview(value)
  if (recent.some(item => !Number.isFinite(new Date(item.occurredAt).getTime()))) throw new Error('Invalid push date.')
  return recent.map(item => ({
    at: item.occurredAt, title: item.title || 'Push notification',
    label: item.type === 'manual' ? 'Manual push' : pushEventLabels[item.type],
    state: deliveryStates[item.status], attention: item.status === 'failed',
  }))
}

function readArcade(value: unknown): Milestone[] {
  return decodeArcadeStudio(value).scheduled.map(rotation => ({
    at: rotation.startsAt, title: rotation.name, label: `${GAMES[rotation.kind].name} rotation`, state: 'Scheduled',
  }))
}

const SOURCES = [
  { id: 'cups', route: 'cup-calendar', label: 'Cups', studio: 'Cup Studio', read: readCups },
  { id: 'seasons', route: 'seasons', label: 'Seasons', studio: 'Season Studio', read: readSeasons },
  { id: 'shop', route: 'shop-config', label: 'Shop', studio: 'Shop Studio', read: readShop },
  { id: 'push', route: 'push-notifications', label: 'Push', studio: 'Push notifications', read: readPush },
  { id: 'arcade', route: 'arcade', label: 'Arcade', studio: 'Arcade Studio', read: readArcade },
] as const

type Source = typeof SOURCES[number]
export type EventCalendarDestination = Source['id']
type Request = (route: Source['route']) => Promise<unknown>
type OpenStudio = (id: EventCalendarDestination) => void
type Range = 'upcoming' | 'recent'
type Event = Milestone & { source: Source }

function eventRow(event: Event, open: OpenStudio) {
  const row = element('li', 'admin-event-row')
  row.dataset.source = event.source.id
  const time = element('time', 'admin-muted', timeFormat.format(event.at))
  time.dateTime = new Date(event.at).toISOString()
  const title = element('span', 'admin-event-label')
  title.append(element('strong', '', event.title), element('span', 'admin-muted', event.label))
  const go = createMenuAction('', `event-calendar-open-${event.source.id}`, () => open(event.source.id))
  go.setAttribute('aria-label', `${event.label} · ${event.title} · ${time.textContent} · ${event.state}. Open ${event.source.studio}`)
  go.append(time, title, adminStatus(event.state, event.attention ? 'attention' : 'neutral'), adminIcon('next'))
  row.append(go)
  return row
}

function dateGroups(events: readonly Event[], open: OpenStudio): HTMLElement[] {
  const groups = new Map<string, HTMLUListElement>()
  for (const event of events) {
    const label = dayFormat.format(event.at)
    const group = groups.get(label) ?? element('ul', 'admin-event-rows')
    group.append(eventRow(event, open))
    groups.set(label, group)
  }
  return [...groups].map(([date, list]) => {
    const group = createUiSurface('section', 'admin-event-day', 'dense')
    group.append(element('h3', '', date), list)
    return group
  })
}

function inRange(at: number, range: Range, now: number): boolean {
  return range === 'upcoming' ? at >= now : at < now && at >= now - RECENT_DAYS * DAY_MS
}

function sourceLoader(source: Source, request: Request, current: () => boolean, update: () => void) {
  const issue = createUiSurface('div', 'admin-event-source-issue', 'dense')
  const message = statusText('admin-muted')
  const retry = createMenuAction(`Retry ${source.label}`, `event-calendar-retry-${source.id}`, () => void load())
  issue.append(message, retry)
  issue.hidden = true
  let entries: Event[] = []
  let loading = false

  async function load() {
    if (!current() || loading) return
    loading = true
    retry.disabled = true
    if (!issue.hidden) message.textContent = `Loading ${source.label}…`
    update()
    try {
      const result = source.read(await request(source.route))
      if (!current()) return
      entries = result.map(event => ({ ...event, source }))
      issue.hidden = true
    } catch {
      if (!current()) return
      message.textContent = `${source.label} calendar unavailable.`
      issue.hidden = false
    } finally {
      loading = false
      retry.disabled = false
      if (current()) update()
    }
  }

  return { id: source.id, issue, load, entries: () => entries, loading: () => loading, failed: () => !issue.hidden }
}

export function createEventCalendar(request: Request, current: () => boolean, open: OpenStudio): HTMLElement {
  const root = createUiSurface('section', 'admin-event-calendar', 'dense')
  root.setAttribute('aria-label', 'Event Calendar')
  const zone = dayFormat.resolvedOptions().timeZone
  const category = element('select', 'admin-announcement-input')
  category.append(new Option('All sources', ''), ...SOURCES.map(source => new Option(source.label, source.id)))
  const ranges = createUiSurface('div', 'admin-actions admin-sections')
  ranges.setAttribute('role', 'group')
  ranges.setAttribute('aria-label', 'Date range')
  const upcoming = createMenuAction('Upcoming', 'event-calendar-upcoming', () => setRange('upcoming'))
  const recent = createMenuAction('Recent', 'event-calendar-recent', () => setRange('recent'))
  ranges.append(upcoming, recent)
  const agenda = element('div', 'admin-event-agenda')
  const status = statusText('admin-muted')
  const controls = element('div', 'admin-event-controls')
  controls.append(adminField('Category', category), ranges)
  const failures = element('div', 'admin-event-source-issues')
  const loaders = SOURCES.map(source => sourceLoader(source, request, current, render))
  failures.append(...loaders.map(loader => loader.issue))
  root.append(element('span', 'admin-muted', `Local time · ${zone}`), controls, failures, status, agenda)
  category.addEventListener('change', render)
  let range: Range = 'upcoming'
  setRange(range)
  for (const loader of loaders) void loader.load()

  function setRange(next: Range) {
    range = next
    upcoming.setAttribute('aria-pressed', String(next === 'upcoming'))
    recent.setAttribute('aria-pressed', String(next === 'recent'))
    render()
  }

  function render() {
    const now = Date.now()
    const direction = range === 'upcoming' ? 1 : -1
    const visible = loaders.filter(loader => !category.value || loader.id === category.value)
    const events = visible.flatMap(loader => loader.entries()).filter(event => inRange(event.at, range, now))
      .sort((a, b) => direction * (a.at - b.at))
    agenda.replaceChildren(...dateGroups(events, id => { if (current()) open(id) }))
    if (events.length || visible.some(loader => loader.failed())) status.textContent = ''
    else if (visible.some(loader => loader.loading())) status.textContent = 'Loading events…'
    else status.textContent = range === 'upcoming' ? 'No upcoming events.' : `No events in the last ${RECENT_DAYS} days.`
  }

  return root
}
