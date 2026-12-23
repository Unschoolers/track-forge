import { canScheduleSeason } from '@/domain/race/cupCalendarAdjustment'
import {
  decodeSeasonRecord, isSeasonId, newSeason, validateSeason, winterSeason, type SeasonCommand, type SeasonDefinition, type SeasonRecord,
} from '@/domain/progression/seasonDefinition'
import { decodeAssetRef, sameBackground, type AssetRef } from '@/domain/contentStudio/cardBackground'
import { decodeSeasonBackgroundDefinitions, type SeasonBackgroundDefinition } from '@/domain/progression/seasonBackground'
import { isHomeTrack, type HomeTrack } from '@/domain/progression/seasonMedia'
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

function assignments<T>(value: unknown, key: string, decode: (input: unknown) => T | undefined) {
  const result = new Map<string, T>()
  if (value === undefined) return result
  if (!Array.isArray(value)) throw new Error(`Invalid season ${key} list.`)
  for (const row of value) {
    const item = object(row) ? decode(row[key]) : undefined
    if (item === undefined || !isSeasonId(row.id) || result.has(row.id)) throw new Error(`Invalid season ${key} assignment.`)
    result.set(row.id, item)
  }
  return result
}

function readLibrary(value: unknown) {
  if (!object(value) || !Array.isArray(value.items) || !Array.isArray(value.windows) ||
    !value.windows.every(cupWindow)) throw new Error('Season calendar unavailable.')
  const items = value.items.map(item => {
    const record = decodeSeasonRecord(item)
    if (!record) throw new Error('Invalid season response.')
    return record
  })
  const music = assignments(value.music, 'track', input => isHomeTrack(input) ? input : undefined)
  const posters = assignments(value.posters, 'poster', decodeAssetRef)
  const backgrounds = value.backgroundRewards === undefined ? [] : decodeSeasonBackgroundDefinitions(value.backgroundRewards)
  if (!backgrounds) throw new Error('Invalid season background rewards.')
  return { items: [bundled, ...items], music, posters, backgrounds, windows: value.windows as CupWindow[] }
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

function seasonIssues(season: SeasonDefinition, published: readonly SeasonDefinition[], windows: CupWindow[]) {
  const issues = validateSeason(season, published)
  if (season.startsAt && !canScheduleSeason(season, Date.now())) issues.push('Choose a Cup starting more than five minutes from now.')
  const dates = windows.filter(window => season.weeks.includes(window.week))
  if (dates.length !== season.weeks.length || dates[0]?.startsAt !== season.startsAt || dates.at(-1)?.endsAt !== season.endsAt)
    issues.push('Choose dates from the latest Cup schedule.')
  return issues
}

function initialRecord(records: SeasonRecord[], selectedId?: string) {
  if (selectedId) return records.find(item => item.definition.id === selectedId) ?? bundled
  const active = records.find(item => seasonState(item) === 'Live')
  const next = records.filter(item => seasonState(item) === 'Scheduled')
    .sort((a, b) => a.definition.startsAt - b.definition.startsAt)[0]
  return active ?? next ?? bundled
}

function blankDraft(source?: SeasonDefinition) {
  const template = newSeason(crypto.randomUUID(), source ?? winterSeason)
  return source ? template : { ...template, free: template.free.map(() => null), founder: template.founder.map(() => null) }
}

async function saveMusic(request: SeasonRequest, id: string, music: Map<string, HomeTrack>, track: HomeTrack) {
  const raw = await request({ action: 'music', id, track, expectedTrack: music.get(id) ?? null }, 'seasons')
  if (!object(raw) || raw.id !== id || raw.track !== track) throw new Error('Could not confirm home music. Reload to check the season.')
  music.set(id, track)
}
async function savePoster(request: SeasonRequest, id: string, posters: Map<string, AssetRef>, poster: AssetRef | null) {
  const raw = await request({ action: 'poster', id, poster, expectedPoster: posters.get(id) ?? null }, 'seasons')
  if (!object(raw) || raw.id !== id || !(poster ? sameBackground(decodeAssetRef(raw.poster), poster) : raw.poster === null))
    throw new Error('Could not confirm the poster. Reload to check the season.')
  if (poster) posters.set(id, poster)
  else posters.delete(id)
}

export function createSeasonLibrary(request: SeasonRequest) {
  let music = new Map<string, HomeTrack>()
  let posters = new Map<string, AssetRef>()
  let backgrounds: readonly SeasonBackgroundDefinition[] = []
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
    music = result.music
    posters = result.posters
    backgrounds = result.backgrounds
    records = result.items
    windows = result.windows
    loaded = true
    if (dirty) return
    current = initialRecord(records, selected ? current.definition.id : undefined)
  }
  async function save<T>(operation: () => Promise<T>) {
    if (busy) throw new Error('A season change is still saving.')
    busy = true
    version++
    try {
      return await operation()
    } finally {
      busy = false
    }
  }
  function homeTrack() { return music.get(current.definition.id) ?? null }
  async function write(action: SeasonCommand['action']) {
    const definition = action === 'cancel' && dirty ? savedDraft(records, current) : current.definition
    if (action === 'publish' && (dirty || !definition.revision)) throw new Error('Save your draft before publishing.')
    if (pending?.action !== action) pending = { action, definition, operationId: crypto.randomUUID() }
    const item = confirmedRecord(await request({ ...pending }, 'seasons'), pending)
    records = [...records.filter(row => row.definition.id !== definition.id), item]
    select(item)
  }
  return {
    request, homeTrack, get poster() { return posters.get(current.definition.id) ?? null },
    get backgroundReward() { return backgrounds.find(item => item.seasonId === current.definition.id) },
    saveMusic: (choice: HomeTrack) => save(() => saveMusic(request, current.definition.id, music, choice)),
    savePoster: (poster: AssetRef | null) => save(() => savePoster(request, current.definition.id, posters, poster)),
    write: (action: SeasonCommand['action']) => save(() => write(action)),
    create(copy: boolean) {
      const draft = blankDraft(copy ? current.definition : undefined)
      select({ state: 'draft', definition: withWindows(draft, suggestedDates(windows, published())) }, true)
    },
    load, select, get records() { return records }, get windows() { return windows },
    get current() { return current }, get dirty() { return dirty }, get busy() { return busy }, get loaded() { return loaded },
    update(definition: SeasonDefinition) { select({ state: 'draft', definition }, true) },
    issues: () => seasonIssues(current.definition, published(), windows),
  }
}
export type SeasonLibrary = ReturnType<typeof createSeasonLibrary>
