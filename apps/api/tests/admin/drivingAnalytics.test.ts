import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { deletionJobId } from '../../src/account/accountDeletionContract.js'
import { analyticsReport } from '../../src/admin/analyticsReport.js'
import { projectDrivingAnalytics, readDrivingAnalytics } from '../../src/admin/drivingAnalytics.js'

const DAY = 86_400_000
const TODAY = 20_000
const midnight = TODAY * DAY
type Row = { userId: string; days: { day: number; ms: number }[] }

function fixture() {
  const state = {
    rows: [] as Row[], deleting: [] as string[], drivingPages: 1, fencePages: 1,
    snapshot: undefined as Record<string, unknown> | undefined,
  }
  const queries = vi.fn((spec: { query: string; parameters?: { name: string; value: unknown }[] }) => {
    const driving = spec.query.includes('driving-time')
    if (!driving && spec.parameters?.[0]?.value !== deletionJobId) throw new Error('Unexpected query.')
    const pages = driving ? state.drivingPages : state.fencePages
    let page = 0
    return {
      hasMoreResults: () => page < pages,
      fetchNext: async () => ({ resources: ++page === 1 ? (driving ? state.rows : state.deleting) : [] }),
    }
  })
  const create = vi.fn(async (value: Record<string, unknown>) => { state.snapshot = { ...value, _etag: '1' } })
  const replace = vi.fn(async (value: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
    if (options.accessCondition.condition !== state.snapshot?._etag) throw new Error('Snapshot changed.')
    state.snapshot = { ...value, _etag: String(Number(state.snapshot?._etag) + 1) }
  })
  const item = () => ({
    read: async () => ({ resource: state.snapshot }),
    replace,
  })
  const players = { items: { query: queries } } as unknown as Container
  const store = { item, items: { create } } as unknown as Container
  return { state, players, store, queries, create, replace }
}

it('starts tracking without backfilling partial days and exposes only fully tracked windows', async () => {
  const { state, players, store, queries } = fixture()
  const start = midnight + DAY / 2
  expect(await readDrivingAnalytics(store)).toEqual({ report: 'driving', caughtUpAt: null, trackingStartedAt: null, windows: [] })
  await projectDrivingAnalytics(players, store, start)
  expect(queries).not.toHaveBeenCalled()
  expect(await readDrivingAnalytics(store)).toMatchObject({ trackingStartedAt: start, windows: [] })
  await projectDrivingAnalytics(players, store, midnight + DAY)
  expect(await readDrivingAnalytics(store)).toMatchObject({ trackingStartedAt: start, windows: [] })
  await projectDrivingAnalytics(players, store, midnight + 2 * DAY)
  expect(await readDrivingAnalytics(store)).toMatchObject({ trackingStartedAt: start,
    windows: [{ days: 1, players: 0, totalMs: 0, frequency: [0] }] })
  expect(state.snapshot?.trackingStartedAt).toBe(start)
  expect(queries).toHaveBeenCalledOnce()
  expect(queries).toHaveBeenCalledWith({
    query: expect.stringContaining('c._ts >= @cutoff'),
    parameters: [{ name: '@cutoff', value: (midnight + DAY - 600_000) / 1000 }],
  }, { maxItemCount: 250 })
})

it('projects independent complete 1, 7 and 30 day windows and excludes deletion fences', async () => {
  const { state, players, store, queries } = fixture()
  await projectDrivingAnalytics(players, store, midnight - 30 * DAY)
  state.rows = [
    { userId: '111', days: Array.from({ length: 30 }, (_, i) => ({ day: TODAY - i - 1, ms: 10 })) },
    { userId: '222', days: [{ day: TODAY - 1, ms: 20 }, { day: TODAY - 7, ms: 30 }] },
    { userId: '333', days: [{ day: TODAY - 8, ms: 40 }, { day: TODAY, ms: 999 }, { day: TODAY - 31, ms: 999 }] },
    { userId: '444', days: [{ day: TODAY - 1, ms: 1000 }] },
    { userId: `guest_${'a'.repeat(32)}`, days: [{ day: TODAY - 1, ms: 2000 }] },
  ]
  state.deleting = ['444', `guest_${'a'.repeat(32)}`]
  await projectDrivingAnalytics(players, store, midnight)
  const report = await analyticsReport(store, new URLSearchParams({ report: 'driving' }), midnight)
  expect(report).toEqual({ report: 'driving', caughtUpAt: midnight, trackingStartedAt: midnight - 30 * DAY, windows: [
    { days: 1, players: 2, totalMs: 30, frequency: [2] },
    { days: 7, players: 2, totalMs: 120, frequency: [0, 1, 0, 0, 0, 0, 1] },
    { days: 30, players: 3, totalMs: 390, frequency: [1, 1, ...Array(27).fill(0), 1] },
  ] })
  expect(JSON.stringify(report)).not.toMatch(/userId|guest_|111|222/)
  expect(queries).toHaveBeenCalledWith({
    query: expect.stringContaining('c._ts >= @cutoff'),
    parameters: [{ name: '@cutoff', value: (midnight - 30 * DAY - 600_000) / 1000 }],
  }, { maxItemCount: 250 })
})

it('rebuilds on late retries without double counting and never replaces newer snapshots with older runs', async () => {
  const { state, players, store, replace } = fixture()
  await projectDrivingAnalytics(players, store, midnight - DAY)
  state.rows = [{ userId: '111', days: [{ day: TODAY - 1, ms: 100 }] }]
  await projectDrivingAnalytics(players, store, midnight)
  state.rows[0]?.days.push({ day: TODAY - 2, ms: 200 })
  await projectDrivingAnalytics(players, store, midnight)
  expect((await readDrivingAnalytics(store)).windows).toEqual([{ days: 1, players: 1, totalMs: 100, frequency: [1] }])
  expect(replace).toHaveBeenCalledTimes(2)
  await projectDrivingAnalytics(players, store, midnight - 1)
  expect(replace).toHaveBeenCalledTimes(2)
})

it.each(['drivingPages', 'fencePages'] as const)('retains the previous snapshot when %s exceeds the budget', async key => {
  const { state, players, store, replace } = fixture()
  await projectDrivingAnalytics(players, store, midnight - DAY)
  const saved = structuredClone(state.snapshot)
  state.rows = [{ userId: '111', days: [{ day: TODAY - 1, ms: 100 }] }]
  state[key] = 41
  await expect(projectDrivingAnalytics(players, store, midnight)).rejects.toThrow(/budget/)
  expect(state.snapshot).toEqual(saved)
  expect(replace).not.toHaveBeenCalled()
})

it('rejects malformed or duplicate rows before replacing the last good snapshot', async () => {
  const { state, players, store } = fixture()
  await projectDrivingAnalytics(players, store, midnight - DAY)
  const saved = structuredClone(state.snapshot)
  state.rows = [{ userId: '111', days: [{ day: TODAY - 1, ms: 100 }, { day: TODAY - 1, ms: 200 }] }]
  await expect(projectDrivingAnalytics(players, store, midnight)).rejects.toThrow(/Invalid driving analytics day/)
  expect(state.snapshot).toEqual(saved)
  state.rows = [{ userId: '111', days: [] }, { userId: '111', days: [] }]
  await expect(projectDrivingAnalytics(players, store, midnight)).rejects.toThrow(/Duplicate/)
  expect(state.snapshot).toEqual(saved)
})
