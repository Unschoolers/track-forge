import type { Container, SqlQuerySpec } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const DAY_MS = 86_400_000
const SUBMISSION_GRACE_MS = 10 * 60_000
const MS_PER_SECOND = 1000
const WINDOWS = { day: 1, week: 7, month: 30 } as const
const PAGE_SIZE = 250
const MAX_PAGES = 40
const PARTITION = 'driving-analytics-v1'
const ID = 'latest'

type DrivingDay = { day: number; ms: number }
type DrivingRow = { userId: string; days: DrivingDay[] }
type DrivingWindow = { days: typeof WINDOWS[keyof typeof WINDOWS]; players: number; totalMs: number; frequency: number[] }
type Snapshot = { caughtUpAt: number; trackingStartedAt: number; windows: DrivingWindow[]; _etag: string }

async function scan<T>(players: Container, query: SqlQuerySpec, visit: (row: T) => void) {
  const iterator = players.items.query<T>(query, { maxItemCount: PAGE_SIZE })
  for (let page = 0; page < MAX_PAGES && iterator.hasMoreResults(); page++) {
    const result = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of result.resources) visit(row)
  }
  if (iterator.hasMoreResults()) throw new Error('Driving analytics exceeded the page budget. Previous snapshot retained.')
}

function validateDrivingRow(row: DrivingRow) {
  if (!isPlayerId(row.userId) || !Array.isArray(row.days)) throw new Error('Invalid driving analytics row.')
  const seen = new Set<number>()
  for (const entry of row.days) {
    if (!entry || !Number.isSafeInteger(entry.day) || entry.day < 0 || !Number.isSafeInteger(entry.ms) ||
      entry.ms < 1 || entry.ms > DAY_MS || seen.has(entry.day)) throw new Error('Invalid driving analytics day.')
    seen.add(entry.day)
  }
}

function emptyWindow(days: DrivingWindow['days']): DrivingWindow {
  return { days, players: 0, totalMs: 0, frequency: Array<number>(days).fill(0) }
}

function addPlayer(window: DrivingWindow, days: readonly DrivingDay[], today: number) {
  const inWindow = days.filter(row => row.day >= today - window.days && row.day < today)
  if (!inWindow.length) return
  window.players++
  window.totalMs += inWindow.reduce((total, row) => total + row.ms, 0)
  const index = inWindow.length - 1
  window.frequency[index] = (window.frequency[index] ?? 0) + 1
}

async function readSnapshot(store: Container) {
  try { return (await withCosmosRetry(() => store.item(ID, PARTITION).read<Snapshot>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

function trackedWindows(trackingStartedAt: number, today: number) {
  return Object.values(WINDOWS).filter(days => (today - days) * DAY_MS >= trackingStartedAt).map(emptyWindow)
}

async function collectWindows(players: Container, windows: DrivingWindow[], today: number) {
  const rows = new Map<string, DrivingDay[]>()
  // A retained day must have been written after its UTC start. Allow for the
  // bounded late-submission window and Cosmos' second-resolution timestamp.
  const oldestDay = today - Math.max(...windows.map(window => window.days))
  const cutoff = Math.floor((oldestDay * DAY_MS - SUBMISSION_GRACE_MS) / MS_PER_SECOND)
  await scan<DrivingRow>(players, {
    query: 'SELECT c.userId,c.days FROM c WHERE c.id = "driving-time" AND c.kind = "driving-time" AND c._ts >= @cutoff',
    parameters: [{ name: '@cutoff', value: cutoff }],
  }, row => {
    validateDrivingRow(row)
    if (rows.has(row.userId)) throw new Error('Duplicate driving analytics player.')
    rows.set(row.userId, row.days)
  })
  if (!rows.size) return
  const deleting = new Set<string>()
  // The shared fence includes registered deletion, guest cleanup and archived accounts.
  await scan<string>(players, { query: 'SELECT VALUE c.userId FROM c WHERE c.id = @id',
    parameters: [{ name: '@id', value: deletionJobId }] }, id => {
    if (typeof id !== 'string') throw new Error('Invalid driving analytics deletion fence.')
    deleting.add(id)
  })
  for (const [id, days] of rows) {
    if (deleting.has(id)) continue
    for (const window of windows) addPlayer(window, days, today)
  }
}

/** Rebuild from rolling player records. A failed scan never replaces the previous snapshot. */
export async function projectDrivingAnalytics(players: Container, store: Container, now: number) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid driving analytics time.')
  const previous = await readSnapshot(store)
  if (previous && (!Number.isSafeInteger(previous.trackingStartedAt) || previous.trackingStartedAt < 0 ||
    !Number.isSafeInteger(previous.caughtUpAt) || previous.caughtUpAt < previous.trackingStartedAt || !previous._etag))
    throw new Error('Invalid driving analytics snapshot.')
  if (previous && previous.caughtUpAt > now) return
  const trackingStartedAt = previous?.trackingStartedAt ?? now
  const today = Math.floor(now / DAY_MS)
  const windows = trackedWindows(trackingStartedAt, today)
  if (windows.length) await collectWindows(players, windows, today)
  const snapshot = { id: ID, projection: PARTITION, caughtUpAt: now, trackingStartedAt, windows }
  if (previous) {
    await withCosmosRetry(() => store.item(ID, PARTITION).replace(snapshot, {
      accessCondition: { type: 'IfMatch', condition: previous._etag },
    }))
  } else {
    await withCosmosRetry(() => store.items.create(snapshot))
  }
}

export async function readDrivingAnalytics(store: Container) {
  const previous = await readSnapshot(store)
  return { report: 'driving' as const, caughtUpAt: previous?.caughtUpAt ?? null,
    trackingStartedAt: previous?.trackingStartedAt ?? null, windows: previous?.windows ?? [] }
}
