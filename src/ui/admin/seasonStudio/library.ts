import { canScheduleSeason } from '@/domain/race/cupCalendarAdjustment'
import {
  decodeSeasonRecord, newSeason, validateSeason, winterSeason, type SeasonCommand, type SeasonDefinition, type SeasonRecord,
} from '@/domain/progression/seasonDefinition'
import { isWeeklyCupId } from '@/domain/race/weeklyEvents'

export type SeasonRequest = (body: Record<string, unknown> | undefined, route: string) => Promise<unknown>
export type CupWindow = { week: number; startsAt: number; endsAt: number }
const bundled: SeasonRecord = { state: 'published', definition: winterSeason }

export function seasonState(record: SeasonRecord, now = Date.now()) {
  if (record.state === 'draft') return 'Draft'
  if (record.state === 'cancelled') return 'Cancelled'
  if (now < record.definition.startsAt) return 'Scheduled'
  return now < record.definition.endsAt ? 'Live' : 'Ended'
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cupWindow(value: unknown): value is CupWindow {
  return object(value) && isWeeklyCupId(value.week) && typeof value.startsAt === 'number' &&
    typeof value.endsAt === 'number' && Number.isSafeInteger(value.startsAt) &&
    Number.isSafeInteger(value.endsAt) && value.startsAt >= 0 && value.endsAt > value.startsAt && value.endsAt <= 8.64e15
}

function readLibrary(value: unknown) {
  if (!object(value) || !Array.isArray(value.items) || !Array.isArray(value.windows) ||
    !value.windows.every(cupWindow)) throw new Error('Season calendar unavailable.')
  const items = value.items.map(item => {
    const record = decodeSeasonRecord(item)
    if (!record) throw new Error('Invalid season response.')
    return record
  })
  return { items: [bundled, ...items], windows: value.windows as CupWindow[] }
}

export function withWindows(season: SeasonDefinition, windows: readonly CupWindow[]): SeasonDefinition {
  const first = windows[0]
  const last = windows.at(-1)
  if (!first || !last) return { ...season, weeks: [], startsAt: 0, endsAt: 0 }
  return { ...season, weeks: windows.map(item => item.week), startsAt: first.startsAt, endsAt: last.endsAt }
}

function suggestedDates(windows: readonly CupWindow[], published: readonly SeasonDefinition[]) {
  const available = windows.filter(window => window.startsAt > Date.now() &&
    published.every(item => item.endsAt <= window.startsAt || window.endsAt <= item.startsAt))
  const first = available[0]
  if (!first) return []
  const gap = available.findIndex((item, index) => item.week !== first.week + index * 7)
  return available.slice(0, gap < 0 ? 4 : Math.min(4, gap))
}

function confirmedRecord(raw: unknown, command: SeasonCommand): SeasonRecord {
  const item = object(raw) && decodeSeasonRecord(raw.item)
  const state = { save: 'draft', publish: 'published', cancel: 'cancelled' }[command.action]
  const definition = command.definition
  const expected = decodeSeasonRecord({ state, definition: { ...definition, revision: definition.revision + 1 } })
  if (!item || JSON.stringify(item) !== JSON.stringify(expected)) throw new Error('Could not confirm the change. Reload to check the season.')
  return item
}

function savedDraft(records: readonly SeasonRecord[], current: SeasonRecord) {
  const saved = records.find(item => item.definition.id === current.definition.id)
  if (saved?.state !== 'draft' || saved.definition.revision !== current.definition.revision)
    throw new Error('Draft changed. Reload before discarding it.')
  return saved.definition
}

export function createSeasonLibrary(request: SeasonRequest) {
  let records: SeasonRecord[] = [bundled]
  let windows: CupWindow[] = []
  let current = bundled
  let loaded = false
  let dirty = false
  let busy = false
  let selected = false
  let pending: SeasonCommand | undefined
  let version = 0
  const published = () => records.filter(row => row.state === 'published').map(row => row.definition)
  function select(item: SeasonRecord, changed = false) {
    current = item
    dirty = changed
    selected = true
    pending = undefined
  }
  async function load() {
    if (busy) return
    const ticket = ++version
    const result = readLibrary(await request(undefined, 'seasons'))
    if (ticket !== version) return
    records = result.items
    windows = result.windows
    loaded = true
    if (dirty) return
    const active = records.find(item => seasonState(item) === 'Live')
    const next = records.filter(item => seasonState(item) === 'Scheduled')
      .sort((a, b) => a.definition.startsAt - b.definition.startsAt)[0]
    const previous = records.find(item => item.definition.id === current.definition.id)
    current = (selected ? previous : active ?? next) ?? bundled
  }
  function create(copy: boolean) {
    const template = newSeason(crypto.randomUUID(), copy ? current.definition : winterSeason)
    const draft = copy ? template : { ...template, free: template.free.map(() => null), founder: template.founder.map(() => null) }
    select({ state: 'draft', definition: withWindows(draft, suggestedDates(windows, published())) }, true)
  }
  async function write(action: SeasonCommand['action']) {
    if (busy) throw new Error('A season change is still saving.')
    const definition = action === 'cancel' && dirty ? savedDraft(records, current) : current.definition
    if (action === 'publish' && (dirty || !definition.revision)) throw new Error('Save your draft before publishing.')
    if (pending?.action !== action) pending = { action, definition, operationId: crypto.randomUUID() }
    busy = true
    version++
    try {
      const item = confirmedRecord(await request({ ...pending }, 'seasons'), pending)
      records = [...records.filter(row => row.definition.id !== definition.id), item]
      select(item)
    } finally {
      busy = false
    }
  }
  return {
    load, create, select, write, get records() { return records }, get windows() { return windows },
    get current() { return current }, get dirty() { return dirty }, get busy() { return busy }, get loaded() { return loaded },
    update(definition: SeasonDefinition) { select({ state: 'draft', definition }, true) },
    issues() {
      const season = current.definition
      const issues = validateSeason(season, published())
      if (season.startsAt && !canScheduleSeason(season, Date.now())) issues.push('Choose a Cup starting more than five minutes from now.')
      const dates = windows.filter(window => season.weeks.includes(window.week))
      if (dates.length !== season.weeks.length || dates[0]?.startsAt !== season.startsAt || dates.at(-1)?.endsAt !== season.endsAt)
        issues.push('Choose dates from the latest Cup schedule.')
      return issues
    },
  }
}
export type SeasonLibrary = ReturnType<typeof createSeasonLibrary>
