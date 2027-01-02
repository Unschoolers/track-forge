import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '../../../../src/domain/race/driftBuild.js'
import { DEFAULT_PLAYER_BUILDS } from '../../../../src/domain/race/playerStatAllocation.js'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '../../../../src/domain/race/playerTuningContract.js'
import { recordTuningUsage, TUNING_DAY_MS as DAY, type TuningObservation } from '../../../../src/domain/race/tuningAnalytics.js'
import { projectTuningAnalytics, readTuningAnalytics, summarizeTuning } from '../../src/admin/tuningAnalytics.js'

const now = 20_000 * DAY
const tuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS.blue })
const blue: TuningObservation = { car: 'blue', mode: 'race', tuning, at: now - 1 }
const red: TuningObservation = { ...blue, car: 'red', tuning: null }
const drift: TuningObservation = { car: 'blue', mode: 'drift', tuning: DEFAULT_DRIFT_BUILD, at: now - DAY * 2 }

it('counts one driver per discipline, separates stock, and groups exact setups and heat cells by car', () => {
  const report = summarizeTuning([[blue, red, drift], [blue], [{ ...blue, at: now - DAY * 8 }]], now)
  expect(report.windows.map(w => w.players)).toEqual([{ race: 2, drift: 0 }, { race: 2, drift: 1 }, { race: 3, drift: 1 }])
  const first = report.windows[0]
  expect(first?.groups.find(g => g.mode === 'race' && g.car === 'blue')).toMatchObject({
    players: 2, stock: 0, heat: Array.from({ length: 5 }, () => [0, 0, 0, 0, 2, 0, 0, 0, 0, 0]),
    top: [{ setup: { mode: 'race', tuning }, players: 2 }],
  })
  expect(first?.groups.find(g => g.mode === 'race' && g.car === 'red')).toMatchObject({ players: 1, stock: 1, top: [] })
  expect(report.windows[1]?.groups.find(g => g.mode === 'drift' && g.car === 'blue')?.heat).toHaveLength(4)
})

it('replaces latest setups, preserves unrelated cars and disciplines, and drops expired observations', () => {
  const next = recordTuningUsage([blue, red, drift, { ...red, car: 'green', at: now - 31 * DAY }], { ...blue, tuning: null, at: now })
  expect(next).toEqual([red, drift, { ...blue, tuning: null, at: now }])
  expect(recordTuningUsage(next, blue)).toEqual(next)
  expect(() => summarizeTuning([[blue, blue]], now)).toThrow('Duplicate')
})

it('reads one identity-free snapshot, excludes deleting accounts, and retains a complete snapshot on budget failure', async () => {
  let snapshot: Record<string, unknown> | undefined
  let pages = 1
  const query = vi.fn((spec: { query: string }) => {
    const progress = spec.query.includes('tuningUsage')
    let page = 0
    return {
      hasMoreResults: () => page < (progress ? pages : 1),
      fetchNext: async () => ({ resources: ++page !== 1 ? [] : progress ?
        [{ userId: '111', tuningUsage: [blue] }, { userId: '222', tuningUsage: [red] }] : ['222'] }),
    }
  })
  const create = vi.fn(async (value: Record<string, unknown>) => { snapshot = { ...value, _etag: '1' } })
  const read = vi.fn(async () => ({ resource: snapshot }))
  const replace = vi.fn()
  const players = { items: { query } } as unknown as Container
  const store = { item: () => ({ read, replace }), items: { create } } as unknown as Container
  expect(await readTuningAnalytics(store)).toEqual({ report: 'tuning', caughtUpAt: null, windows: [] })
  await projectTuningAnalytics(players, store, now)
  expect(query).toHaveBeenCalledTimes(2)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ query: expect.stringContaining('c._ts >= @cutoff') }), { maxItemCount: 250 })
  expect(create).toHaveBeenCalledOnce()
  const report = await readTuningAnalytics(store)
  expect(report.windows[0]?.players.race).toBe(1)
  expect(JSON.stringify(report)).not.toMatch(/userId|222/)
  await projectTuningAnalytics(players, store, now)
  expect(query).toHaveBeenCalledTimes(2)
  pages = 41
  await expect(projectTuningAnalytics(players, store, now + DAY)).rejects.toThrow('page budget')
  expect(replace).not.toHaveBeenCalled()
  expect(await readTuningAnalytics(store)).toEqual(report)
})
