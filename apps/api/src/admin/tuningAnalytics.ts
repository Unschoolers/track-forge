import type { Container, SqlQuerySpec } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import {
  TUNING_DAY_MS, TUNING_LEVELS, TUNING_TOP_LIMIT, TUNING_WINDOWS,
  decodeTuningObservation, emptyTuningGroups, tuningAttributes, tuningPoints,
  type TuningGroup, type TuningObservation, type TuningReport, type TuningWindowDays, type UsedSetup,
} from '../../../../src/domain/race/tuningAnalytics.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PARTITION = 'tuning-analytics-v1'
const ID = 'latest'
const PAGE_SIZE = 250
const MAX_PAGES = 40
const MS_PER_SECOND = 1_000
const MAX_OBSERVATIONS = 8
type Snapshot = TuningReport & { readonly _etag?: string }
type Group = Omit<TuningGroup, 'heat' | 'top' | 'players' | 'stock'> & {
  players: number; stock: number; heat: number[][]
  setups: Map<string, { setup: UsedSetup; players: number }>
}

function emptyWindow(days: TuningWindowDays) {
  const groups = emptyTuningGroups<Group>((mode, car) => ({
    mode, car, players: 0, stock: 0, heat: tuningAttributes(mode).map(() => Array<number>(TUNING_LEVELS).fill(0)), setups: new Map(),
  }))
  return { days, groups, players: { race: 0, drift: 0 } }
}

function addSetup(group: Group, observation: TuningObservation) {
  group.players++
  const { mode, tuning } = observation
  const setup: UsedSetup = mode === 'race' ? { mode, tuning } : { mode, tuning }
  if (tuning === null) { group.stock++; return }
  const points = tuningPoints(setup)
  points.forEach((value, i) => {
    const row = group.heat[i]
    if (row) row[value - 1] = (row[value - 1] ?? 0) + 1
  })
  const key = JSON.stringify(setup)
  const entry = group.setups.get(key)
  if (entry) entry.players++
  else group.setups.set(key, { setup, players: 1 })
}

function observations(value: unknown) {
  if (!Array.isArray(value) || value.length > MAX_OBSERVATIONS) throw new Error('Invalid tuning usage.')
  const rows = value.map(item => {
    const observation = decodeTuningObservation(item)
    if (!observation) throw new Error('Invalid tuning observation.')
    return observation
  })
  if (new Set(rows.map(row => `${row.mode}:${row.car}`)).size !== rows.length) throw new Error('Duplicate tuning observations.')
  return rows
}

function addPlayer(window: ReturnType<typeof emptyWindow>, rows: readonly TuningObservation[], now: number) {
  const recent = rows.filter(row => row.at >= now - window.days * TUNING_DAY_MS && row.at <= now)
  const modes = new Set(recent.map(row => row.mode))
  for (const mode of modes) window.players[mode]++
  for (const row of recent) {
    const group = window.groups.find(item => item.mode === row.mode && item.car === row.car)
    if (group) addSetup(group, row)
  }
}

function finalGroup({ setups, ...group }: Group): TuningGroup {
  return { ...group, top: [...setups.values()].sort((a, b) => b.players - a.players ||
    JSON.stringify(a.setup).localeCompare(JSON.stringify(b.setup))).slice(0, TUNING_TOP_LIMIT) }
}

export function summarizeTuning(rows: Iterable<unknown>, now: number): TuningReport {
  const windows = TUNING_WINDOWS.map(emptyWindow)
  for (const raw of rows) {
    const entries = observations(raw)
    for (const window of windows) addPlayer(window, entries, now)
  }
  return { report: 'tuning', caughtUpAt: now, windows: windows.map(window => ({ ...window, groups: window.groups.map(finalGroup) })) }
}

async function scan<T>(players: Container, query: SqlQuerySpec, visit: (row: T) => void) {
  const iterator = players.items.query<T>(query, { maxItemCount: PAGE_SIZE })
  for (let page = 0; page < MAX_PAGES && iterator.hasMoreResults(); page++) {
    const result = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of result.resources) visit(row)
  }
  if (iterator.hasMoreResults()) throw new Error('Tuning analytics exceeded the page budget. Previous snapshot retained.')
}

async function readSnapshot(store: Container) {
  try { return (await withCosmosRetry(() => store.item(ID, PARTITION).read<Snapshot>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

async function collect(players: Container, now: number) {
  const rows = new Map<string, unknown>()
  const cutoff = Math.floor((now - TUNING_WINDOWS[2] * TUNING_DAY_MS) / MS_PER_SECOND)
  await scan<{ userId: string; tuningUsage: unknown }>(players, {
    query: 'SELECT c.userId,c.tuningUsage FROM c WHERE c.id = "progress" AND c._ts >= @cutoff AND IS_DEFINED(c.tuningUsage) AND NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    parameters: [{ name: '@cutoff', value: cutoff }],
  }, row => {
    if (!isPlayerId(row.userId) || rows.has(row.userId)) throw new Error('Invalid tuning analytics player.')
    rows.set(row.userId, row.tuningUsage)
  })
  if (rows.size) await scan<string>(players, {
    query: 'SELECT VALUE c.userId FROM c WHERE c.id = @id', parameters: [{ name: '@id', value: deletionJobId }],
  }, id => { rows.delete(id) })
  return rows.values()
}

export async function projectTuningAnalytics(players: Container, store: Container, now: number) {
  const previous = await readSnapshot(store)
  if (previous && (previous.caughtUpAt === null || !previous._etag)) throw new Error('Invalid tuning snapshot.')
  if (previous?.caughtUpAt !== null && previous?.caughtUpAt !== undefined && previous.caughtUpAt >= now) return
  const report = summarizeTuning(await collect(players, now), now)
  const snapshot = { ...report, id: ID, projection: PARTITION }
  if (previous?._etag) await withCosmosRetry(() => store.item(ID, PARTITION).replace(snapshot, {
    accessCondition: { type: 'IfMatch', condition: previous._etag },
  }))
  else await withCosmosRetry(() => store.items.create(snapshot))
}

export async function readTuningAnalytics(store: Container): Promise<TuningReport> {
  const item = await readSnapshot(store)
  return { report: 'tuning', caughtUpAt: item?.caughtUpAt ?? null, windows: item?.windows ?? [] }
}
