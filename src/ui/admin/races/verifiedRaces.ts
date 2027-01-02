import { isCarId } from '@/domain/carId'
import { MAX_HISTORY_RACES } from '@/domain/progression/progressionHistory'
import { carLabel, vehicleArt } from './racePresentation'
import { createUiSurface, element } from '@/ui/dom'
import { playerRecord, validCount, type AdminPlayerData } from '../playerData'
import { adminTime } from '../adminTime'
import { raceBinding } from './raceEvidence'

const VERIFIED_LIMIT = 25
const MAX_FIELD_CHARS = 128
const MICROS_PER_SECOND = 1_000_000
const MILLIS_PER_SECOND = 1_000
const TIME_DECIMALS = 3
const DIGEST = /^[a-f0-9]{64}$/

const SOURCES = {
  drift: { label: 'Solo Drift', coverage: 'Last 32 verified Solo Drift receipts, in recorded order. Finish times, dates, and allocations were not stored.' },
  ranked: { label: 'Ranked', coverage: 'Current replay-verified personal bests by course, revision and setup category. Older or slower runs may be unavailable.' },
  cup: { label: 'Official Cup', coverage: 'Replay-verified official round submissions with a retained proof receipt. Older Cup records, practice and overall results are outside this view.' },
  arcade: { label: 'Arcade', coverage: 'Current replay-verified personal bests by Arcade board. Attempt history, board names and course revisions are unavailable in these records.' },
} as const

export type VerifiedSource = keyof typeof SOURCES
export const RACE_SOURCE_OPTIONS = [['career', 'Career receipts'], ['drift', SOURCES.drift.label],
  ['ranked', SOURCES.ranked.label], ['cup', SOURCES.cup.label], ['arcade', SOURCES.arcade.label]] as const

export function isVerifiedSource(value: string): value is VerifiedSource {
  return Object.hasOwn(SOURCES, value)
}

function invalid(): never { throw new Error('Invalid verified race evidence.') }
function text(value: unknown) { return typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD_CHARS ? value : invalid() }
function count(value: unknown) { return validCount(value) ? value : invalid() }
function digest(value: unknown) { return typeof value === 'string' && DIGEST.test(value) ? value : invalid() }
function duration(value: unknown, units: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return invalid()
  return `${(value / units).toFixed(TIME_DECIMALS)} s`
}

function readRanked(data: AdminPlayerData) {
  if (data.mode !== 'normal' && data.mode !== 'ghost' && data.mode !== 'time-trial') invalid()
  const mode = { normal: 'Race', ghost: 'Ghost', 'time-trial': 'Time trial' }
  return { group: mode[data.mode], result: duration(data.timeMicros, MICROS_PER_SECOND), fields: [], identifiers: [
    `Course key ${digest(data.trackId)}`, `Revision ${digest(data.revision)}`, `Build ${data.build === 'stock' ? 'stock' : digest(data.build)}`] }
}

function readCup(data: AdminPlayerData) {
  if (typeof data.projected !== 'boolean') invalid()
  const group = data.driftPoints === undefined ? 'Cup race' : 'Cup Drift'
  const points = data.driftPoints === undefined ? [] : [`${count(data.driftPoints)} points`]
  return { group, result: duration(data.timeMicros, MICROS_PER_SECOND), fields: [`Week ${count(data.week)} · Round ${count(data.round) + 1}`, ...points,
    data.projected ? 'Result projection recorded' : 'Result projection unavailable'], identifiers: [`Course key ${digest(data.trackId)}`, `Revision ${digest(data.revision)}`] }
}

function readArcade(data: AdminPlayerData) {
  if (typeof data.distance !== 'number' || !Number.isFinite(data.distance) || data.distance < 0) invalid()
  const fields: string[] = []
  if (data.count !== 0) fields.push(`Count ${count(data.count)}`)
  if (data.distance !== 0) fields.push(`Distance ${data.distance}`)
  return { group: 'Arcade personal bests', result: duration(data.timeMs, MILLIS_PER_SECOND), fields, identifiers: [`Board key ${digest(data.board)}`] }
}

function readDrift(data: AdminPlayerData) {
  return { group: 'Solo Drift receipts', result: `${count(data.score)} points`, fields: [`+${count(data.xp)} XP · +${count(data.newStars)} stars`], identifiers: [
    `Course key ${text(data.course)}`, `Race ID ${text(data.raceId)}`] }
}

const DECODERS = { drift: readDrift, ranked: readRanked, cup: readCup, arcade: readArcade }

export function decodeVerifiedRaces(value: unknown, source: VerifiedSource) {
  const data = playerRecord(value)
  const limit = source === 'drift' ? MAX_HISTORY_RACES : VERIFIED_LIMIT
  if (data?.version !== 1 || data.source !== source || data.limit !== limit || !Array.isArray(data.rows) ||
      data.rows.length > limit || typeof data.more !== 'boolean') invalid()
  const rows = data.rows.map((raw: unknown) => {
    const row = playerRecord(raw)
    if (!row || !isCarId(row.car)) invalid()
    return { ...DECODERS[source](row), car: row.car, at: source === 'drift' ? undefined : count(row.at) }
  })
  return { source, binding: raceBinding(data.binding), name: data.displayName === null ? 'Unnamed player' : text(data.displayName),
    rows: rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), more: data.more, limit }
}

export function verifiedRaces(data: ReturnType<typeof decodeVerifiedRaces>) {
  const root = createUiSurface('section', 'admin-list admin-receipts', 'dense')
  const source = SOURCES[data.source]
  root.append(element('h2', '', data.name), element('h3', '', source.label), element('p', 'admin-muted', source.coverage))
  if (data.more) root.append(element('p', 'admin-muted', `Latest ${data.limit} records shown.`))
  if (!data.rows.length) root.append(element('p', '', 'No matching verified records in this source.'))
  for (const [group, rows] of groupRows(data.rows)) {
    const section = createUiSurface('section', 'admin-case admin-verified-group', 'dense')
    section.append(element('h4', '', group))
    for (const row of rows) section.append(recordRow(row))
    root.append(section)
  }
  return root
}

type EvidenceRow = ReturnType<typeof decodeVerifiedRaces>['rows'][number]
function groupRows(rows: readonly EvidenceRow[]) {
  const result = new Map<string, EvidenceRow[]>()
  for (const row of rows) {
    const grouped = result.get(row.group)
    if (grouped) grouped.push(row)
    else result.set(row.group, [row])
  }
  return result
}

function recordRow(row: EvidenceRow) {
  const line = element('div', 'admin-race-record-line')
  const headline = element('div', 'admin-verified-result')
  headline.append(vehicleArt(row.car), element('strong', '', carLabel(row.car)), element('strong', 'admin-verified-score', row.result))
  line.append(headline)
  for (const field of row.fields) line.append(element('p', 'admin-muted', field))
  if (row.at !== undefined) line.append(adminTime(row.at))
  const keys = element('details', 'admin-verified-keys')
  keys.append(element('summary', '', 'Record identifiers'))
  for (const field of row.identifiers) keys.append(element('p', '', field))
  line.append(keys)
  return line
}
