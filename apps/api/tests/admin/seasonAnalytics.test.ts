import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import { analyticsReport } from '../../src/admin/analyticsReport.js'
import { projectSeason } from '../../src/admin/seasonAnalytics.js'

const now = FORGE_PASS.startsAt
const request = new URLSearchParams({ report: 'season' })
function fixture(pages: unknown[][]) {
  const query = vi.fn(() => ({
    hasMoreResults: () => pages.length > 0,
    fetchNext: async () => ({ resources: pages.shift() }),
  }))
  let resource: Record<string, unknown> | undefined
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
  expect(result).toMatchObject({ report: 'season', seasonId: FORGE_PASS.id, caughtUpAt: now, dailyLevels: 22, cupLevels: 2, cupDrivers: 2 })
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
