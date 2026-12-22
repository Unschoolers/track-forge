import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import { analyticsReport } from '../../src/admin/analyticsReport.js'
import { projectSeason } from '../../src/admin/seasonAnalytics.js'

const now = FORGE_PASS.startsAt
const request = new URLSearchParams({ report: 'season' })
function fixture(pages: unknown[][], initial?: Record<string, unknown>) {
  const query = vi.fn(() => ({
    hasMoreResults: () => pages.length > 0,
    fetchNext: async () => ({ resources: pages.shift() }),
  }))
  let resource = initial
  const upsert = vi.fn(async (row: Record<string, unknown>) => { resource = { ...row, _etag: 'private' } })
  const item = vi.fn(() => ({ read: async () => ({ resource }) }))
  return { players: { items: { query } } as unknown as Container, query, item, upsert,
    store: { items: { upsert }, item } as unknown as Container }
}

it('projects one level per account, includes Cup levels and returns only one aggregate point read', async () => {
  const rows = [{ days: 0, cups: 0 }, { days: 19, cups: 1 }, { days: 3, cups: 1 }]
  const { store, players, query, upsert, item } = fixture([[rows[0]], [], rows.slice(1)])
  await projectSeason(players, store, now)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('NOT IS_DEFINED(c.accountDeletionRequestedAt)'),
    parameters: [{ name: '@season', value: FORGE_PASS.id }],
  }), expect.anything())
  const result = await analyticsReport(store, request, now)
  expect(item).toHaveBeenCalledOnce()
  expect(upsert).toHaveBeenCalledOnce()
  expect(result).toMatchObject({ report: 'season', seasonId: FORGE_PASS.id, caughtUpAt: now,
    dailyLevels: 22, cupLevels: 2, cupDrivers: 2, cupDailyLevels: 22 })
  expect(result).toHaveProperty('levels', Array.from({ length: 21 }, (_, i) => Number([0, 4, 20].includes(i))))
  expect(JSON.stringify(result)).not.toContain('private')
})

it('distinguishes no projection from no players, and never publishes incomplete or invalid snapshots', async () => {
  const { players, store, query, upsert } = fixture([[{ days: 20, cups: 1 }]])
  await projectSeason(players, store, now - 1)
  expect(query).not.toHaveBeenCalled()
  expect(await analyticsReport(store, request, now)).toMatchObject({ caughtUpAt: null })
  await expect(projectSeason(players, store, now)).rejects.toThrow(/level/)
  expect(upsert).not.toHaveBeenCalled()
  await projectSeason(players, store, now)
  expect(await analyticsReport(store, request, now)).toMatchObject({ caughtUpAt: now, cupDrivers: 0 })
  const large = fixture(Array.from({ length: 100 }, () => [{ days: 1, cups: 0 }]))
  await expect(projectSeason(large.players, large.store, now)).rejects.toThrow(/budget/)
  expect(large.upsert).not.toHaveBeenCalled()
})

it('rebuilds a snapshot after recovery, retries and deletion without accumulating credits', async () => {
  const pages = [[{ days: 16, cups: 3 }, { days: 3, cups: 0 }]]
  const { players, store } = fixture(pages)
  await projectSeason(players, store, now)
  const final = FORGE_PASS.endsAt
  for (const time of [final, final + 1]) {
    pages.push([{ days: 16, cups: 4 }])
    await projectSeason(players, store, time)
    expect(await analyticsReport(store, request, time)).toMatchObject({
      dailyLevels: 16, cupLevels: 4, cupDrivers: 1, cupDailyLevels: 16, caughtUpAt: time,
      levels: [...Array(20).fill(0), 1],
    })
  }
})

it('counts daily credits only for players with Cup credits and preserves missing legacy cohorts', async () => {
  const { players, store } = fixture([[{ days: 5, cups: 2 }, { days: 4, cups: 0 }, { days: 0, cups: 1 }]],
    { levels: Array(21).fill(0), dailyLevels: 0, cupLevels: 0, cupDrivers: 0, caughtUpAt: now })
  expect(await analyticsReport(store, request, now)).toMatchObject({ cupDailyLevels: null })
  await projectSeason(players, store, now)
  expect(await analyticsReport(store, request, now)).toMatchObject({
    dailyLevels: 9, cupLevels: 3, cupDrivers: 2, cupDailyLevels: 5,
  })
})

it.each([{ days: -1, cups: 2 }, { days: 3, cups: -1 }, { days: 0.5, cups: 0.5 }, { days: 19, cups: 2 }])(
  'preserves the last good snapshot when a later page has invalid credit counts %j', async invalid => {
    const pages = [[{ days: 1, cups: 0 }]]
    const { players, store, upsert } = fixture(pages)
    await projectSeason(players, store, now)
    const saved = await analyticsReport(store, request, now)
    pages.push([{ days: 1, cups: 1 }], [invalid])
    await expect(projectSeason(players, store, now + 1)).rejects.toThrow(/level/)
    expect(upsert).toHaveBeenCalledOnce()
    expect(await analyticsReport(store, request, now + 1)).toEqual(saved)
  })

it('publishes the final allowed page and withholds the whole next refresh if it exceeds the budget', async () => {
  const pages = Array.from({ length: 20 }, () => [{ days: 0, cups: 1 }])
  const { players, store, upsert } = fixture(pages)
  await projectSeason(players, store, now)
  pages.push(...Array.from({ length: 21 }, () => [{ days: 2, cups: 0 }]))
  await expect(projectSeason(players, store, now + 1)).rejects.toThrow(/budget/)
  expect(upsert).toHaveBeenCalledOnce()
  expect(await analyticsReport(store, request, now + 1)).toMatchObject({ caughtUpAt: now, cupDrivers: 20, dailyLevels: 0 })
})
